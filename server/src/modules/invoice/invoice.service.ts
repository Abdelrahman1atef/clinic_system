import { assertCurrent, expectedVersion, staleWrite, requiredVersion } from '../../shared/version';
import { AppError, conflict, forbidden, notFound, setupRequired, type SetupProvider } from '../../shared/errors';
import { captureIssuedInvoice } from '../accounting/accounting.service';
import * as permissionService from '../permission/permission.service';
import * as entitlementService from '../entitlement/entitlement.service';
import { invalidateDashboard } from '../../shared/cache';
import { holdCurrency } from '../../shared/currency-lock';
import { logger } from '../../config/logger';
import { CARE_EPISODE_POLICY_MODE } from '../../config/env';
import {
  checkInPaymentSatisfied, consultationFee, statusOf, taxOf, type CheckinPaymentRuleValue, type InvoiceStatusValue, type LineKindValue, type VisitCategoryValue,
} from '../../shared/billing-math';
import type { CheckInPaymentQuery, WalkInVisitQuery } from '../../shared/checkin-payment';
import { errorFields } from '../../shared/log/error-fields';
import { money } from '../../shared/money';
import { personRef } from '../../shared/person';
import { nextSequenceTx, padSequence } from '../../shared/sequence';
import { addDays, dateInZone, isoDate, nowInZone, parseDate } from '../../shared/time';
import { applicationsFor, findAppliedCredit } from './invoice.settlement.repository';
import * as auditService from '../audit/audit.service';
import * as coverageService from '../patient/patient.coverage.service';
import * as treatmentPlanService from '../treatment-plan/treatment-plan.service';
import { sessionLabels } from '../treatment-plan/treatment-plan.sessions';
import { followUpSequenceOfAppointment, visitCategoryOf } from '../encounter/encounter.visit-category';
import * as appointmentService from '../appointment/appointment.service';
import * as repo from './invoice.repository';
import { buildStatement, presentApplication, statementLimit } from './invoice.statement';
import { runBeforeIssue, runDocumentsOf, runOnIssued, type EInvoiceSeller } from '../../shared/einvoice-hooks';
import { markOverdue } from '../billing/billing.service';
import { lineColumns, priceLine, totalColumns, type PricingHeader } from './invoice.calc';
import {
  BILLABLE_PLAN_STATUSES, CONSULTATION_DESCRIPTION, INVOICE_PREFIX, NOTHING_TO_BILL_REASON, VISIT_CANCELLED_REASON, canTransition, type BillAs, type BillingState, type NoChargeReason,
  type NothingToSendReason,
} from './invoice.constants';
import { allowedBranchIds, worksIn } from '../branch/branch.service';
import { clinicDigits, fromUnits, toUnits, zero } from '../../shared/currency-context';
import { standingWith } from '../../shared/payment-standing';
import { emitBillEvent, type BillEventKind } from '../../shared/billing-events';
import { hasAtMostDigits } from '../../shared/currency-units';
import { lockActiveEpisodeMember, lockCareEpisode } from '../care-episode/care-episode.lock';

/**
 * 047 (MVP v1.45 §6 rule 35): a manual or plan invoice is filed in the patient's branch, as before, when the member works
 * there; otherwise in the member's active branch (the desk that issues it).
 */
const invoiceBranch = (patientBranch: string, actor: { branch_id: string }): string => (worksIn(patientBranch) ? patientBranch : actor.branch_id);

/**
 * 022 (MVP v1.17 §12 rules 12-24, research R4-R7): invoices. A draft is built from a completed visit (consultation fee
 * by visit category, completed procedures at their snapshots), by hand, or later from a treatment plan; its lines are
 * priced against a coverage and tax snapshot taken on the visit day and re-priced on every change. Issuing freezes it
 * and takes the next gap-free number of the year.
 */

export interface Actor {
  id: string;
  organization_id: string;
  branch_id: string;
}

export interface RequestMeta {
  ip_address: string | null;
  user_agent: string | null;
}

export const NO_META: RequestMeta = { ip_address: null, user_agent: null };

/** A doctor's Invoices Read is `summary`: their own visits' invoices, totals without payment detail. */
export type Scope = 'all' | 'summary';

/** Statuses of an invoice that still owes money (issued, partially paid, overdue) — 023's payment messages read them. */
export const OPEN_STATUSES = repo.OPEN_STATUSES;

const fieldError = (field: string, key: string) => new AppError(422, key, [{ field, key }]);
const isUniqueViolation = (error: unknown) => !!error && typeof error === 'object' && (error as { code?: unknown }).code === 'P2002';

// ---- line and snapshot building ------------------------------------------------------------------------------------

export interface NewLine {
  service_id: string | null;
  procedure_id: string | null;
  planned_procedure_id: string | null;
  line_kind: LineKindValue;
  description: string;
  quantity: number;
  unit_price: string;
  discount: string;
  tooth_number: number | null;
  vat_exempt: boolean;
  /** 057 (MVP v1.57 §12): a `plan_agreement` line names the agreement version and the phase it bills. */
  plan_agreement_id?: string | null;
  treatment_phase_id?: string | null;
}

type Snapshot = Pick<PricingHeader, 'file_type' | 'coverage_expired' | 'vat_exempt_reason'> & {
  /** 052 (MVP v1.50 §12 rule 16): the route the snapshot was taken for. */
  bill_as: BillAs;
  insurance_company_id: string | null;
  discount_pct: number | null;
  copay_pct: number | null;
  medication_copay_pct: number | null;
  /** Percent as a decimal string. */
  vat_rate: string;
};

type BillingSettings = NonNullable<Awaited<ReturnType<typeof repo.findOrganizationBilling>>>;

const settingsOrThrow = async (organization_id: string, tx?: repo.Tx): Promise<BillingSettings> => {
  const settings = await repo.findOrganizationBilling(organization_id, tx);
  if (!settings) throw notFound('errors.not_found');
  return settings;
};

type Decimalish = { toString(): string } | null | undefined;

/** A provider's own fees as billing reads them (a provider who cannot be resolved has none). */
type ProviderFees = { new_consultation_fee: Decimalish; follow_up_fee: Decimalish } | null | undefined;

/**
 * Rule 14 in one place (049, MVP v1.47 §5 SR2): the provider's own fee for the category, else the clinic default, in minor units —
 * `null` when neither was ever chosen (*not set*, never read as 0).
 */
const feeFor = async (
  provider: ProviderFees,
  category: VisitCategoryValue,
  settings: Pick<BillingSettings, 'default_new_consultation_fee' | 'default_follow_up_fee' | 'follow_up_fees'>,
  appointment_id?: string | null,
): Promise<number | null> => {
  const units = (v: Decimalish) => (v === null || v === undefined ? null : toUnits(v.toString()));
  // Owner decision 2026-12-29: a follow-up is priced by its number inside its window, and the number is read from the redemption the
  // arrival wrote - one source, so the price and the slot it was given cannot disagree. A visit with no appointment (a walk-in that
  // has not arrived) has no number yet and takes the clinic's single fee, which is what the desk collected for it before the ladder.
  const follow_up_sequence = category === 'follow_up' && appointment_id ? await followUpSequenceOfAppointment(appointment_id) : null;
  return consultationFee({
    provider: { new_consultation_fee: units(provider?.new_consultation_fee), follow_up_fee: units(provider?.follow_up_fee) },
    category,
    follow_up_sequence,
    settings: {
      default_new_consultation_fee: units(settings.default_new_consultation_fee),
      default_follow_up_fee: units(settings.default_follow_up_fee),
      follow_up_fees: (settings.follow_up_fees ?? []).map((f) => ({ sequence: f.sequence, amount: units(f.amount) })),
    },
  });
};

/** The provider a `setup_required` refusal names. */
const setupProviderOf = (id: string, p: { first_name: string; last_name: string; first_name_ar: string | null; last_name_ar: string | null }): SetupProvider => ({
  id, first_name: p.first_name, last_name: p.last_name, first_name_ar: p.first_name_ar, last_name_ar: p.last_name_ar,
});

/** 049 (MVP v1.47 §5 SR4): fee refusals at the desk only in a clinic entitled to billing — without it nothing is collected there. */
const billingEntitled = (organization_id: string) => entitlementService.hasModule(organization_id, 'core.billing');

/** Rule 16: the clinic exempts its citizens and the patient's nationality is the branch's country. */
const isCitizenExempt = (settings: BillingSettings, patient: { nationality: string | null }, country: string | null) =>
  settings.vat_exempt_citizens && !!patient.nationality && !!country && patient.nationality === country;

/**
 * Rule 15 and 16: the coverage in force on `day` and the tax terms — frozen on the invoice. 052 (MVP v1.50 §12 rule 16): the `cash`
 * route bills the patient as cash — no insurer, copay or file discount, whatever coverage is on file; the tax terms are the same.
 */
const snapshotOn = async (
  patient: { id: string; branch_id: string; nationality: string | null }, organization_id: string, day: string, settings: BillingSettings, billAs: BillAs = 'coverage'
): Promise<Snapshot> => {
  const [coverage, country] = await Promise.all([
    billAs === 'coverage' ? coverageService.coverageOn(patient.id, organization_id, day) : Promise.resolve(null),
    repo.branchCountry(patient.branch_id),
  ]);
  const expired = coverage?.file_type === 'insurance' && coverage.status === 'expired';
  const citizen = isCitizenExempt(settings, patient, country);
  return {
    bill_as: billAs,
    file_type: coverage?.file_type ?? 'cash',
    insurance_company_id: coverage?.insurance_company?.id ?? null,
    discount_pct: coverage?.discount_pct ?? null,
    copay_pct: coverage?.copay_pct ?? null,
    medication_copay_pct: coverage?.medication_copay_pct ?? null,
    coverage_expired: expired,
    vat_rate: settings.vat_rate.toString(),
    vat_exempt_reason: citizen ? 'citizen' : 'none',
  };
};

/** The invoice columns a snapshot sets (a new draft, a refresh, a resend, the desk's switch of route). */
const snapshotColumns = (s: Snapshot) => ({
  bill_as: s.bill_as,
  file_type: s.file_type,
  insurance_company_id: s.insurance_company_id,
  discount_pct: s.discount_pct,
  copay_pct: s.copay_pct,
  medication_copay_pct: s.medication_copay_pct,
  coverage_expired: s.coverage_expired,
  vat_rate: s.vat_rate.toString(),
  vat_exempt_reason: s.vat_exempt_reason,
});

const ZERO = { patient_paid: 0, insurer_paid: 0, credit_patient: 0, credit_insurer: 0 };

const headerOf = (s: Snapshot, discount: { type: 'fixed' | 'percentage' | null; amount: string | number } = { type: null, amount: 0 }): PricingHeader => ({
  ...s,
  discount_type: discount.type,
  discount_amount: discount.amount,
});

/** What a visit's own lines come to: the lines, and how many of its completed procedures were left out as billed elsewhere. */
interface VisitLines {
  lines: NewLine[];
  /** 065: an eligible free follow-up gets a documentation line with no charge. */
  recordsFreeFollowUp: boolean;
  /** Completed procedures of the visit. */
  completed: number;
  /** Of those, the ones already on another live invoice (directly or through a plan invoice). */
  billedElsewhere: number;
  /** 037 (MVP v1.33 §12 rule 29): the live check-in invoice of the visit's appointment — it bills the consultation. */
  checkIn: { id: string; status: string } | null;
  /** 049 (MVP v1.47 §12 rule 14): the consultation is undecided — its fee was never chosen and no check-in invoice bills it. */
  feeUnset: boolean;
  /** 052 (MVP v1.50 §12 rules 14, 39): another live invoice of the visit exists — these lines are supplementary (no consultation). */
  supplementary: boolean;
}

/**
 * Rule 14: the consultation line (065 also records a confirmed free follow-up) and the visit's completed procedures not yet on
 * another invoice — directly, or through a plan invoice of their planned item or of any item it was amended from. Runs inside the
 * caller's transaction (`tx`), after `repo.lockPatientBilling`, so what it reads as billed cannot change before the lines are written.
 * `except`: the invoice(s) whose own lines do not count as billed elsewhere (the draft being rebuilt; 052 — a visit's own invoices
 * when its rule-27 reason is worked out). 052 (MVP v1.50 §12 rules 14, 39): the consultation goes only on the visit's first live
 * invoice — never on a supplementary one.
 */
const encounterLines = async (enc: repo.BillingEncounter, settings: BillingSettings, except?: repo.ExceptInvoices, tx?: repo.Tx): Promise<VisitLines> => {
  const fee = await feeFor(enc.provider, enc.visit_category, settings, enc.appointment_id);
  const lines: NewLine[] = [];
  const exceptIds = except === undefined ? [] : typeof except === 'string' ? [except] : [...except];
  // 037 (rule 29): the consultation was paid at reception on the appointment's check-in invoice — never billed twice.
  const [live, supplementary, consultationElsewhere] = await Promise.all([
    enc.appointment_id ? repo.findLiveByAppointment(enc.appointment_id, tx) : Promise.resolve(null),
    repo.hasOtherVisitInvoice(enc.id, exceptIds, tx),
    // Audit A1: what stands for the consultation is an actual consultation line on another live invoice, not any other invoice.
    repo.hasConsultationOnOther(enc.id, exceptIds, tx),
  ]);
  const checkIn = live ? { id: live.id, status: live.status } : null;
  // 065: document only on the first live invoice; an older issued invoice may have only procedure lines.
  // A saved no-charge decision also stays in effect until there is newly billable work.
  const recordsFreeFollowUp = fee === 0 && enc.visit_category === 'follow_up' &&
    enc.no_charge_reason === null && !checkIn && !consultationElsewhere && !supplementary;
  if (fee !== null && (fee > 0 || recordsFreeFollowUp) && !checkIn && !consultationElsewhere) {
    lines.push({
      service_id: null, procedure_id: null, planned_procedure_id: null, line_kind: 'consultation', description: CONSULTATION_DESCRIPTION[enc.visit_category],
      quantity: 1, unit_price: fromUnits(fee), discount: zero(), tooth_number: null, vat_exempt: false,
    });
  }
  const chains = await repo.findPlannedChains(enc.procedures.map((p) => p.planned_procedure_id).filter((id): id is string => !!id), tx);
  const [billedProcedures, billedPlanned] = await Promise.all([
    repo.findBilledProcedureIds(enc.procedures.map((p) => p.id), exceptIds, tx),
    repo.findBilledPlannedIds([...new Set([...chains.values()].flat())], exceptIds, tx),
  ]);
  // 057 (MVP v1.57 §12, FR-006): work of a fixed-price plan is covered by its agreement - the visit never bills it one by one.
  const fixedItems = await repo.findFixedPlanItemIds(enc.procedures.map((p) => p.planned_procedure_id).filter((id): id is string => !!id), tx);
  let billedElsewhere = 0;
  for (const p of enc.procedures) {
    const chain = p.planned_procedure_id ? (chains.get(p.planned_procedure_id) ?? [p.planned_procedure_id]) : [];
    if (billedProcedures.has(p.id) || chain.some((id) => billedPlanned.has(id)) || (p.planned_procedure_id !== null && fixedItems.has(p.planned_procedure_id))) {
      billedElsewhere += 1;
      continue;
    }
    lines.push({
      service_id: p.service_id, procedure_id: p.id, planned_procedure_id: null, line_kind: p.service?.line_kind ?? 'procedure', description: p.name,
      quantity: p.quantity, unit_price: money(p.unit_price.toString()), discount: money(p.discount.toString()), tooth_number: p.tooth_number, vat_exempt: p.service?.vat_exempt ?? false,
    });
  }
  return { lines, recordsFreeFollowUp, completed: enc.procedures.length, billedElsewhere, checkIn, feeUnset: fee === null && !checkIn && !consultationElsewhere, supplementary };
};

/**
 * MVP v1.17 §12 rule 27 (revised 2026-10-08, R1): a visit has something to bill when a line's unit price × quantity is above 0 —
 * the consultation fee, or a completed procedure not billed elsewhere. A priced line fully discounted still counts (the invoice
 * records the waiver).
 */
const hasInvoiceLines = (built: VisitLines) =>
  built.recordsFreeFollowUp || built.lines.some((line) => toUnits(line.unit_price) * line.quantity > 0);

/**
 * Rule 27 (R2): the system reason of a visit with nothing to bill — `covered_by_plan` when it had completed procedures and every one
 * is already on another live invoice, `free_follow_up` for a follow-up at a fee of 0, none otherwise (the visit is *Not invoiced*).
 * 049 (MVP v1.47 §12 rule 27): a consultation whose fee was never chosen is undecided, not free — no reason, so the visit stays
 * *Not invoiced* until the fee is chosen and its invoice made.
 */
const systemReasonOf = (enc: repo.BillingEncounter, built: VisitLines): NoChargeReason | null => {
  if (built.feeUnset) return null;
  if (built.completed > 0 && built.billedElsewhere === built.completed) return 'covered_by_plan';
  if (enc.visit_category === 'follow_up') return 'free_follow_up';
  // 056 (MVP v1.56 §12 rule 27): a session of an open plan has no consultation fee - nothing to bill is not a gap.
  if (enc.visit_category === 'treatment_session') return 'treatment_session';
  return null;
};

/** A line the visit itself put on its invoice — a procedure line or the system's consultation line (no service); anything else was added by hand. */
const isVisitOwnLine = (i: { procedure_id: string | null; line_kind: string; service_id: string | null }) =>
  i.procedure_id !== null || (i.line_kind === 'consultation' && i.service_id === null);

/** `position` staggers created_at by a millisecond so lines created together keep their order (lines are listed by creation). */
const itemData = (invoice_id: string, line: NewLine, header: PricingHeader, position = 0) => ({
  created_at: new Date(Date.now() + position),
  invoice_id,
  service_id: line.service_id,
  procedure_id: line.procedure_id,
  planned_procedure_id: line.planned_procedure_id,
  plan_agreement_id: line.plan_agreement_id ?? null,
  treatment_phase_id: line.treatment_phase_id ?? null,
  line_kind: line.line_kind,
  description: line.description,
  quantity: line.quantity,
  unit_price: line.unit_price,
  discount: line.discount,
  tooth_number: line.tooth_number,
  vat_exempt: line.vat_exempt,
  ...lineColumns(priceLine(line, header)),
});

const assertDiscount = (line: Pick<NewLine, 'quantity' | 'unit_price' | 'discount'>) => {
  if (toUnits(line.discount) > toUnits(line.unit_price) * line.quantity) throw fieldError('discount', 'invoice.discount_too_high');
};

/** The pricing snapshot an invoice row carries. */
const headerOfInvoice = (invoice: repo.InvoiceRow): PricingHeader => ({
  file_type: invoice.file_type,
  discount_pct: invoice.discount_pct,
  copay_pct: invoice.copay_pct,
  medication_copay_pct: invoice.medication_copay_pct,
  coverage_expired: invoice.coverage_expired,
  vat_rate: invoice.vat_rate,
  vat_exempt_reason: invoice.vat_exempt_reason,
  discount_type: invoice.discount_type,
  discount_amount: invoice.discount_amount,
});

/** Re-prices every line and the totals of an invoice (inside its transaction). */
const reprice = async (tx: repo.Tx, id: string) => {
  const invoice = await repo.findPlain(tx, id);
  const items = await repo.findItems(tx, id);
  const header = headerOfInvoice(invoice);
  const priced = items.map((item) => ({ item, shares: priceLine({ ...item, line_kind: item.line_kind }, header) }));
  for (const { item, shares } of priced) await repo.updateItem(tx, item.id, lineColumns(shares));
  const totals = totalColumns(priced.map((p) => p.shares), header, invoice);
  await repo.updateInvoice(tx, id, totals);
};

export const removeDraftProcedureLines = async (tx: repo.Tx, invoiceId: string, itemIds: string[]) => {
  await repo.deleteItems(tx, itemIds);
  await reprice(tx, invoiceId);
};

type AuditChanges = Record<string, { before: unknown; after: unknown }> | null;

/** An audit entry about an invoice that its own service records (the middleware cannot see it, or would record it wrongly). */
const recordInvoice = (action: 'create' | 'update' | 'read', invoice: { id: string; branch_id: string }, changes: AuditChanges, actor: Actor, meta: RequestMeta) =>
  auditService.record({
    organization_id: actor.organization_id,
    branch_id: invoice.branch_id,
    user_id: actor.id,
    action,
    entity_type: 'invoice',
    entity_id: invoice.id,
    description: auditService.describe(action, 'invoice', invoice.id),
    changes,
    ip_address: meta.ip_address,
    user_agent: meta.user_agent,
  });

/**
 * The automatic draft, `POST /encounters/:id/invoice` and `POST /treatment-plans/:id/invoices` (both self-audited sub-paths).
 * `POST /invoices` is recorded by the audit middleware, so the manual draft does not come through here.
 */
const recordCreate = (
  invoice: { id: string; branch_id: string; encounter_id: string | null; appointment_id?: string | null; patient_id: string },
  actor: Actor,
  meta: RequestMeta,
  extra: AuditChanges = null
) =>
  recordInvoice(
    'create',
    invoice,
    {
      status: { before: null, after: 'draft' },
      patient_id: { before: null, after: invoice.patient_id },
      encounter_id: { before: null, after: invoice.encounter_id },
      // 037: a check-in invoice names its appointment.
      ...(invoice.appointment_id ? { appointment_id: { before: null, after: invoice.appointment_id } } : {}),
      // 052 (MVP v1.50 §12 rules 38–39): a sent bill names its route; a supplementary invoice says so.
      ...(extra ?? {}),
    },
    actor,
    meta
  );

// ---- creating drafts -----------------------------------------------------------------------------------------------

interface Base {
  organization_id: string;
  branch_id: string;
  patient_id: string;
  encounter_id: string | null;
  treatment_plan_id: string | null;
  /** 037 (MVP v1.33 §12 rule 28): set on a check-in invoice only. */
  appointment_id?: string | null;
  invoice_date: string;
  created_by: string;
  notes?: string | null;
}

/**
 * Writes a draft in one transaction. Its lines come from `build`, which runs after the patient's billing lock (review fix 9), so
 * the check for work already billed and the insert of the new lines cannot interleave with another draft of the same patient.
 */
const persistDraft = (base: Base, snapshot: Snapshot, build: (tx: repo.Tx) => Promise<NewLine[]>, beforeBillingLock?: (tx: repo.Tx) => Promise<void>) =>
  repo.transaction(async (tx) => {
    // The episode serialization root must be acquired before the patient billing lock.
    if (beforeBillingLock) await beforeBillingLock(tx);
    await repo.lockPatientBilling(tx, base.patient_id);
    return writeDraft(tx, base, snapshot, await build(tx));
  });

/** The draft row and its lines, priced on the snapshot — inside the caller's transaction, after the patient's billing lock. */
const writeDraft = async (tx: repo.Tx, base: Base, snapshot: Snapshot, lines: NewLine[]) => {
  const header = headerOf(snapshot);
  const totals = totalColumns(lines.map((l) => priceLine(l, header)), header, ZERO);
  const financialAttribution = await repo.invoiceAttribution(tx, base);
  const invoice = await repo.createInvoice(tx, {
    ...base,
    ...financialAttribution,
    invoice_date: parseDate(base.invoice_date),
    // 052 (MVP v1.50 §12 rule 16): `bill_as` with the coverage it was taken for.
    ...snapshotColumns(snapshot),
    ...totals,
  });
  if (lines.length > 0) await repo.createItems(tx, lines.map((l, i) => itemData(invoice.id, l, header, i)));
  return invoice;
};

const requireActivePatient = async (patient_id: string, organization_id: string) => {
  const patient = await repo.findPatient(patient_id, organization_id);
  if (!patient) throw notFound('errors.patient_not_found');
  if (patient.status !== 'active') throw conflict('errors.patient_inactive');
  return patient;
};

/**
 * A new draft of a visit — its first invoice or, 052 (MVP v1.50 §12 rule 39), a supplementary one while its other invoices are all
 * issued (`encounterLines` then leaves the consultation and their work out). `onlyBillable`: no draft when nothing is billable
 * (`null`). A race on the draft index answers with the draft that won.
 */
const createForEncounter = async (
  enc: repo.BillingEncounter, actor: Actor, meta: RequestMeta, billAs: BillAs = 'coverage', onlyBillable = false
): Promise<{ id: string; created: boolean } | null> => {
  const [patient, settings] = await Promise.all([requireActivePatient(enc.patient_id, actor.organization_id), settingsOrThrow(actor.organization_id)]);
  const day = isoDate(enc.encounter_date);
  const snapshot = await snapshotOn(patient, actor.organization_id, day, settings, billAs);
  const base: Base = { organization_id: actor.organization_id, branch_id: enc.branch_id, patient_id: enc.patient_id, encounter_id: enc.id, treatment_plan_id: null, invoice_date: day, created_by: actor.id };
  try {
    const made = await repo.transaction(async (tx) => {
      await lockEpisodeTeamForParent(tx, { type: 'encounter', id: enc.id }, actor);
      await repo.lockPatientBilling(tx, enc.patient_id);
      const built = await encounterLines(enc, settings, undefined, tx);
      if (onlyBillable && !hasInvoiceLines(built)) return null;
      // #722: the visit's own lines are held to the exclusive-group rule the manual paths already ask.
      const clash = await visitGroupClash(tx, { id: '', encounter_id: enc.id }, built.lines, actor.organization_id);
      if (clash) throw visitGroupRefusal(clash);
      return { invoice: await writeDraft(tx, base, snapshot, built.lines), supplementary: built.supplementary };
    });
    if (!made) return null;
    await recordCreate(made.invoice, actor, meta, made.supplementary ? { supplementary: { before: null, after: true } } : null);
    return { id: made.invoice.id, created: true };
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    // Two requests raced: the partial unique index let one draft through; the other answers with that invoice.
    const existing = await repo.findDraftByEncounter(enc.id);
    if (!existing) throw error;
    return { id: existing.id, created: false };
  }
};

/**
 * `POST /encounters/:id/invoice` (R4): the visit's open draft; with no live invoice a new one (*charging anyway*); 052 (MVP v1.50
 * §12 rule 39): with only issued invoices, a supplementary draft for the work on none of them (the route of the newest), else the
 * invoice the visit shows. 409 until the visit is completed. Answering with an existing invoice is a read of it (§17 — the
 * sub-path is self-audited, so the service records it).
 */
export const invoiceForEncounter = async (encounterId: string, actor: Actor, meta: RequestMeta) => {
  const enc = await repo.findEncounter(encounterId, actor.organization_id);
  if (!enc || !worksIn(enc.branch_id)) throw notFound('errors.encounter_not_found');
  if (enc.status !== 'completed') throw conflict('invoice.encounter_not_completed');
  const invoices = await repo.findVisitInvoices(enc.id);
  const draft = invoices.find((i) => i.status === 'draft');
  let outcome: { id: string; created: boolean } | null = draft ? { id: draft.id, created: false } : null;
  if (!outcome && invoices.length === 0) outcome = await createForEncounter(enc, actor, meta);
  if (!outcome && invoices.length > 0) {
    const shown = shownInvoice(invoices);
    outcome = (await createForEncounter(enc, actor, meta, invoices[0].bill_as, true)) ?? (shown ? { id: shown.id, created: false } : null);
  }
  if (!outcome) throw notFound('billing.invoice_not_found');
  const invoice = await detailOf(outcome.id, actor.organization_id, 'all');
  if (!outcome.created) void recordInvoice('read', { id: outcome.id, branch_id: enc.branch_id }, null, actor, meta);
  return { invoice, created: outcome.created };
};

// ---- the consultation among the visit's services (owner 2026-10-24, MVP v1.38 §12 rule 35) ------------------------------

/**
 * Where a visit's consultation stands: on the appointment's check-in invoice, on the visit's own invoice, on neither although one
 * exists (its line was removed by hand), not charged (rule 27's reason), no fee for the category, or still to bill (rule 14 at completion).
 * 049 (MVP v1.47 §12 rule 35): `fee_not_set` — the category's fee was never chosen, so the consultation is undecided.
 */
export type ConsultationState = 'check_in_invoice' | 'visit_invoice' | 'not_on_invoice' | 'no_charge' | 'no_fee' | 'fee_not_set' | 'pending';

/**
 * `GET /encounters/:encounterId/consultation` (owner 2026-10-24, MVP v1.38 §12 rule 35): the consultation as one of the visit's
 * services — its category, the rule-14 fee, the amount it is (or will be) billed at and the invoice that bills it, read by the rules
 * that build the visit's lines (rule 29: the appointment's live check-in invoice bills it, else the visit's own invoice), so the list
 * never shows it twice or at another price. A doctor's summary scope reaches only their own visits (rule 31).
 */
export const visitConsultation = async (encounterId: string, actor: Actor, scope: Scope) => {
  const enc = await repo.findEncounter(encounterId, actor.organization_id);
  if (!enc || (scope === 'summary' && enc.provider_id !== actor.id)) throw notFound('errors.encounter_not_found');
  const settings = await settingsOrThrow(actor.organization_id);
  const fee = await feeFor(enc.provider, enc.visit_category, settings, enc.appointment_id);
  const [checkIn, invoices, held] = await Promise.all([
    enc.appointment_id ? repo.findLiveByAppointment(enc.appointment_id) : null,
    repo.findVisitInvoices(enc.id),
    repo.findVisitConsultationLine(enc.id),
  ]);
  // 052 (MVP v1.50 §12 rules 14, 35): the visit's live invoice that holds the consultation line, else its first live invoice
  // (a supplementary invoice never carries the consultation).
  const visitInvoice = (held ? invoices.find((i) => i.id === held.invoice_id) : undefined) ?? invoices.at(-1) ?? null;
  const billing = checkIn ?? visitInvoice;
  const line = checkIn ? await repo.findConsultationLine(checkIn.id) : held;
  // 049 (rule 35): a fee never chosen leaves the consultation undecided — unless it is billed somewhere or the visit was waived.
  const undecided = fee === null && !line && !checkIn && !enc.no_charge_reason;
  const state: ConsultationState = line
    ? checkIn ? 'check_in_invoice' : 'visit_invoice'
    : undecided ? 'fee_not_set' : billing ? 'not_on_invoice' : enc.no_charge_reason ? 'no_charge' : fee !== null && fee > 0 ? 'pending' : 'no_fee';
  return {
    visit_category: enc.visit_category,
    // 049: `null` = not set (the visit's services list shows *Fee not set* with the link to the provider's fees).
    fee: fee === null ? null : fromUnits(fee),
    amount: line ? moneyOf(line.total) : state === 'pending' && fee !== null ? fromUnits(fee) : zero(),
    state,
    invoice: billing ? { id: billing.id, invoice_number: billing.invoice_number, status: billing.status } : null,
    no_charge_reason: enc.no_charge_reason,
    // Owner review 2026-10-31: a treatment session reads with its plan and its session number (*Session 2 of 3 planned*).
    session: enc.treatment_plan_id && enc.visit_category === 'treatment_session' ? ((await sessionLabels([enc.treatment_plan_id], actor.organization_id)).byEncounter.get(enc.id) ?? null) : null,
  };
};

// ---- the check-in invoice (037, MVP v1.33 §12 rule 28) ---------------------------------------------------------------

/** Appointments whose consultation can still be collected at reception (today only); 039: a patient paying at the desk too. */
const CHECK_IN_BILLABLE = ['scheduled', 'confirmed', 'awaiting_payment', 'checked_in', 'in_progress'];

/**
 * Rule 14 for an appointment: the visit category (the visit's fixed one once it started, else the rule's answer for the day) and
 * the provider's fee for it, else the clinic default — what the check-in invoice charges and what 039's desk waits for. 049: `null`
 * when that fee was never chosen.
 */
const checkInFee = async (apt: repo.BillingAppointment, settings: BillingSettings, day: string, actor: Actor, told?: VisitCategoryValue) => {
  const visit = apt.encounters[0] ?? null;
  // 054: the category fixed at the arrival (or told by the arrival being decided), then the visit's, else the rule's answer for the day.
  const category = told ?? apt.visit_category ?? visit?.visit_category ?? (await visitCategoryOf({ patient_id: apt.patient_id, provider_id: apt.provider_id, date: day }, actor, 'all')).category;
  return { category, fee: await feeFor(apt.provider, category, settings, apt.id) };
};

/**
 * `POST /appointments/:id/invoice` (037, owner decision D4 — the consultation paid at reception before the doctor): the appointment's
 * live check-in invoice, or a new draft with one consultation line at the provider's fee for the visit category (the visit's fixed
 * category once it started, else the rule's answer for the day). A zero-fee follow-up issues as settled under rule 17.
 * Other zero fees, appointments outside today's open statuses, and visits already billing the consultation are refused.
 */
export const invoiceForAppointment = async (appointmentId: string, actor: Actor, meta: RequestMeta) => {
  const apt = await repo.findAppointment(appointmentId, actor.organization_id);
  if (!apt) throw notFound('errors.appointment_not_found');
  const settings = await settingsOrThrow(actor.organization_id);
  const day = nowInZone(settings.timezone).date;
  // 047 (MVP v1.45 §6 rule 35): the check-in fee of an appointment of the member's branches only.
  if (!worksIn(apt.branch_id)) throw notFound('errors.appointment_not_found');
  if (!CHECK_IN_BILLABLE.includes(apt.status) || isoDate(apt.date) !== day) throw conflict('invoice.appointment_not_billable');

  const existing = await repo.findLiveByAppointment(apt.id);
  if (existing) {
    void recordInvoice('read', { id: existing.id, branch_id: existing.branch_id }, null, actor, meta);
    return { invoice: await detailOf(existing.id, actor.organization_id, 'all'), created: false };
  }
  const visit = apt.encounters[0] ?? null;
  if (visit && (await repo.visitHasConsultation(visit.id))) throw conflict('invoice.visit_already_invoiced');

  const { category, fee } = await checkInFee(apt, settings, day, actor);
  // 049 (MVP v1.47 §12 rule 28, §5 SR5 c): a fee never chosen is refused with the link to it.
  if (fee === null) throw setupRequired('consultation_fees', setupProviderOf(apt.provider_id, apt.provider));
  if (fee < 0 || (fee === 0 && category !== 'follow_up')) throw fieldError('appointment_id', 'invoice.no_consultation_fee');

  const patient = await requireActivePatient(apt.patient_id, actor.organization_id);
  const snapshot = await snapshotOn(patient, actor.organization_id, day, settings);
  const line: NewLine = {
    service_id: null, procedure_id: null, planned_procedure_id: null, line_kind: 'consultation', description: CONSULTATION_DESCRIPTION[category],
    quantity: 1, unit_price: fromUnits(fee), discount: zero(), tooth_number: null, vat_exempt: false,
  };
  try {
    const invoice = await persistDraft(
      { organization_id: actor.organization_id, branch_id: apt.branch_id, patient_id: apt.patient_id, encounter_id: null, treatment_plan_id: null, appointment_id: apt.id, invoice_date: day, created_by: actor.id },
      snapshot,
      async (tx) => {
        // The visit may have started and billed the consultation since the first appointment read.
        const current = await repo.findAppointment(apt.id, actor.organization_id, tx);
        const currentVisit = current?.encounters[0];
        if (currentVisit && (await repo.visitHasConsultation(currentVisit.id, tx))) throw conflict('invoice.visit_already_invoiced');
        return [line];
      },
      (tx) => lockEpisodeTeamForParent(tx, { type: 'appointment', id: apt.id }, actor)
    );
    await recordCreate(invoice, actor, meta);
    return { invoice: await detailOf(invoice.id, actor.organization_id, 'all'), created: true };
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    // Two requests raced: the partial unique index let one through; the other answers with that invoice.
    const live = await repo.findLiveByAppointment(apt.id);
    if (!live) throw error;
    return { invoice: await detailOf(live.id, actor.organization_id, 'all'), created: false };
  }
};

// ---- payment before the waiting room (039, MVP v1.35 §8 rule 22, §12 rule 33) ----------------------------------------

/** Rule 33 on a stored invoice row (decimal columns). */
const admitsPatient = (rule: CheckinPaymentRuleValue, invoice: { status: string; patient_balance: { toString(): string }; patient_paid: { toString(): string } }, applied = 0) =>
  checkInPaymentSatisfied(rule, {
    status: invoice.status as InvoiceStatusValue,
    patient_balance: toUnits(invoice.patient_balance.toString()),
    patient_paid: toUnits(invoice.patient_paid.toString()) + applied,
  });

/**
 * The appointment module's check-in gate (registered in `invoice.hooks.ts`): a check-in waits at the desk when the clinic requires
 * payment first, the appointment is dated today (the check-in invoice is for today only — rule 28), its live check-in invoice does
 * not satisfy the clinic's rule yet and the consultation fee of its visit category is above 0. An appointment whose provider or
 * patient can no longer be resolved has no fee to wait for. 049 (MVP v1.47 §8 rule 22, §5 SR5 a): a fee never chosen is refused
 * with `setup_required` before anything is written — the desk cannot tell whether to collect.
 */
export const checkInPaymentDue = async ({ appointment_id, actor, force = false, category, tx }: CheckInPaymentQuery): Promise<boolean> => {
  const settings = await settingsOrThrow(actor.organization_id, tx);
  // 046 (MVP v1.44 §8 rule 28): an arrival on another day (moved to today) pays first even when the clinic does not ask it.
  if (!settings.checkin_payment_required && !force) return false;
  const apt = await repo.findAppointment(appointment_id, actor.organization_id, tx);
  if (!apt) return false;
  const day = nowInZone(settings.timezone).date;
  // An early arrival (force) is checked in today: its booked date is moved in the same write.
  if (!force && isoDate(apt.date) !== day) return false;
  const live = await repo.findLiveByAppointment(apt.id, tx);
  if (live && admitsPatient(settings.checkin_payment_rule, live)) return false;
  if (live && settings.checkin_payment_rule === 'any_amount') {
    const [, incoming] = await findAppliedCredit(tx, actor.organization_id, live.id);
    if (admitsPatient(settings.checkin_payment_rule, live, toUnits(incoming._sum.amount?.toString() ?? '0'))) return false;
  }
  let fee: number | null;
  try {
    ({ fee } = await checkInFee(apt, settings, day, actor, category));
  } catch (error) {
    if (error instanceof AppError && error.status === 404) return false;
    throw error;
  }
  if (fee === null) {
    if (await billingEntitled(actor.organization_id)) throw setupRequired('consultation_fees', setupProviderOf(apt.provider_id, apt.provider));
    return false;
  }
  return fee > 0;
};

/**
 * Today's consultation fee of a walk-in of this patient with this provider (the visit category's — rule 14), while the clinic
 * collects first; `undefined` when nothing is collected first or the provider or patient cannot be resolved. 049: a fee never
 * chosen is refused with `setup_required` (§5 SR5 a–b) in a clinic entitled to billing.
 */
const walkInFee = async ({ patient_id, provider_id, actor }: WalkInVisitQuery): Promise<number | undefined> => {
  const settings = await settingsOrThrow(actor.organization_id);
  if (!settings.checkin_payment_required) return undefined;
  const [provider] = await repo.findProviderFees([provider_id], actor.organization_id);
  if (!provider) return undefined;
  let fee: number | null;
  try {
    const { category } = await visitCategoryOf({ patient_id, provider_id, date: nowInZone(settings.timezone).date }, actor, 'all');
    fee = await feeFor(provider, category, settings);
  } catch (error) {
    if (error instanceof AppError && error.status === 404) return undefined;
    throw error;
  }
  if (fee === null) {
    if (await billingEntitled(actor.organization_id)) throw setupRequired('consultation_fees', setupProviderOf(provider.id, provider));
    return undefined;
  }
  return fee;
};

/**
 * Owner 2026-10-23 (MVP v1.37 §8 rule 22): a doctor's walk-in visit must pass the desk while the clinic collects first and
 * today's consultation of this patient with this provider (the visit category's fee — rule 14) is above 0. 049 (MVP v1.47 §8
 * rule 23): a fee never chosen is refused with `setup_required` (it was let through as 0).
 */
export const walkInVisitPaymentDue = async (query: WalkInVisitQuery): Promise<boolean> => ((await walkInFee(query)) ?? 0) > 0;

/**
 * 049 (MVP v1.47 §8 rule 23, §5 SR5 a): the desk's walk-in check-in asks before its appointment is made — a fee never chosen while
 * the clinic collects first is refused with `setup_required`, so no walk-in appointment is left behind.
 */
export const assertWalkInFeeSet = async (query: WalkInVisitQuery): Promise<void> => {
  await walkInFee(query);
};

/**
 * After money moved on an invoice (a payment) or it was issued (a zero patient share is issued settled): when it is the check-in
 * invoice of an Awaiting-payment appointment and now satisfies the clinic's rule, the patient goes on to the waiting room
 * (`appointmentService.admitAfterPayment`, audited there). Runs after the write committed and never fails it: a failure is logged
 * and the desk can still check the patient in again or let them in.
 */
export const admitIfPaid = async (invoiceId: string, actor: Actor, meta: RequestMeta = NO_META, paymentNotifies = false) => {
  try {
    const invoice = await repo.findCheckInState(invoiceId, actor.organization_id);
    if (!invoice?.appointment_id) return;
    const settings = await settingsOrThrow(actor.organization_id);
    if (!admitsPatient(settings.checkin_payment_rule, invoice)) {
      if (settings.checkin_payment_rule !== 'any_amount') return;
      const [, incoming] = await findAppliedCredit(undefined, actor.organization_id, invoiceId);
      if (!admitsPatient(settings.checkin_payment_rule, invoice, toUnits(incoming._sum.amount?.toString() ?? '0'))) return;
    }
    await appointmentService.admitAfterPayment(invoice.appointment_id, invoice.invoice_number, actor, meta, paymentNotifies);
  } catch (error) {
    logger.error('billing: admission after payment failed', { invoice_id: invoiceId, ...errorFields(error) });
  }
};

// ---- no-charge visits (MVP v1.17 §12 rule 27, revised 2026-10-08) ---------------------------------------------------

/** The no-charge columns of a visit, as the completion response and the waiver answer them. */
export type NoChargeFields = {
  no_charge_reason: NoChargeReason | null;
  no_charge_note: string | null;
  no_charge_by: string | null;
  no_charge_at: Date | null;
};

/** Rule 27 (R3): a completed visit's billing state — its live invoice, else its stored reason, else *Not invoiced*. */
export type VisitBillingState = {
  state: BillingState;
  /** Set for `no_charge` only (a reason kept under a live invoice does not show). */
  reason: NoChargeReason | null;
  invoice_id?: string;
  invoice_status?: string;
  /** `covered_by_plan`: the live invoice that already bills the visit's work, when it is known. */
  plan_invoice_id?: string;
};

export const billingStateOf = (invoice: { id: string; status: string } | null, reason: NoChargeReason | null): VisitBillingState => {
  if (invoice) return { state: 'invoiced', reason: null, invoice_id: invoice.id, invoice_status: invoice.status };
  return reason ? { state: 'no_charge', reason } : { state: 'not_invoiced', reason: null };
};

/** Statuses of an issued invoice that still owe money (the shown invoice prefers one of them). */
const OWING_STATUSES: readonly string[] = repo.OPEN_STATUSES;

/**
 * 052 (MVP v1.50 §12 rule 27, *Billing state*): the one invoice a visit with several live ones shows — its draft, else the newest
 * still owing a patient balance, else the newest. `null` when it has none.
 */
export const shownInvoice = <T extends { status: string; patient_balance: { toString(): string }; created_at: Date }>(rows: readonly T[]): T | null => {
  const newest = [...rows].sort((a, b) => b.created_at.getTime() - a.created_at.getTime());
  return (
    newest.find((r) => r.status === 'draft') ??
    newest.find((r) => OWING_STATUSES.includes(r.status) && toUnits(r.patient_balance.toString()) > 0) ??
    newest[0] ??
    null
  );
};

const fieldsOf = (r: NoChargeFields): NoChargeFields => ({ no_charge_reason: r.no_charge_reason, no_charge_note: r.no_charge_note, no_charge_by: r.no_charge_by, no_charge_at: r.no_charge_at });

/**
 * Rule 27 (R2, R5): the reason a completion leaves on the visit — none while it has something to bill; otherwise a person's waiver
 * stays, else the system reason (`free_follow_up`, `covered_by_plan`, or none).
 */
const targetReason = (enc: repo.BillingEncounter, built: VisitLines): NoChargeReason | null => {
  // 037 (rule 29): a visit paid at check-in is invoiced (by that invoice), never *No charge*.
  if (hasInvoiceLines(built) || built.checkIn) return null;
  return enc.no_charge_reason === 'waived' ? 'waived' : systemReasonOf(enc, built);
};

/**
 * Writes the reason only when it changes (a kept reason keeps its original who and when). A system reason records who completed the
 * visit and when; clearing removes all four columns. Inside the caller's transaction.
 */
const applyReason = async (tx: repo.Tx, enc: repo.BillingEncounter, target: NoChargeReason | null, actor: Actor): Promise<NoChargeFields> => {
  if (target === enc.no_charge_reason) return fieldsOf(enc);
  const data = target
    ? { no_charge_reason: target, no_charge_note: null, no_charge_by: actor.id, no_charge_at: new Date() }
    : { no_charge_reason: null, no_charge_note: null, no_charge_by: null, no_charge_at: null };
  return fieldsOf(await repo.setNoCharge(tx, enc.id, data));
};

/**
 * What the completion response gains from billing: the live invoice's id (only when there is one — never a dead *Open invoice*), the
 * visit's no-charge columns as they now stand and its billing state. The columns sit at the top level on purpose: the audit
 * middleware's entry for `POST /encounters/:id/complete` diffs the response against the visit as it was, so a reason set or cleared
 * by this completion is recorded in that one entry, with the reason (§17, one entry per event).
 */
export type CompletionBilling = NoChargeFields & {
  invoice_id?: string;
  billing_state: VisitBillingState;
};

const completionOf = (fields: NoChargeFields, invoice: { id: string; status: string } | null): CompletionBilling => ({
  ...(invoice ? { invoice_id: invoice.id } : {}),
  ...fields,
  billing_state: billingStateOf(invoice, fields.no_charge_reason),
});

/** First completion (or a re-completion without a live invoice): a draft when there is something to bill, otherwise the reason. */
const draftOrReason = async (enc: repo.BillingEncounter, actor: Actor): Promise<CompletionBilling> => {
  const patient = await repo.findPatient(enc.patient_id, actor.organization_id);
  if (!patient || patient.status !== 'active') {
    // R2: an inactive or deceased patient's visit gets no draft and no reason — it is listed as *Not invoiced*.
    logger.info('billing: automatic draft skipped, patient is not active', { encounter_id: enc.id });
    return completionOf(fieldsOf(enc), null);
  }
  const settings = await settingsOrThrow(actor.organization_id);
  const day = isoDate(enc.encounter_date);
  const snapshot = await snapshotOn(patient, actor.organization_id, day, settings);
  const base: Base = { organization_id: actor.organization_id, branch_id: enc.branch_id, patient_id: enc.patient_id, encounter_id: enc.id, treatment_plan_id: null, invoice_date: day, created_by: actor.id };
  try {
    const outcome = await repo.transaction(async (tx) => {
      // Audit A1: the visit row first - the order of a *Cancel visit* and a send (encounter, the visit's invoices, the patient's billing lock).
      await repo.lockEncounterStatus(tx, enc.id);
      // What counts as billed is read under the patient's billing lock, as for every draft (review fix 9).
      await repo.lockPatientBilling(tx, enc.patient_id);
      // 052: a *Send bill* or *Create invoice* that committed a draft since the completion looked — that invoice is the visit's.
      const appeared = await repo.findVisitInvoices(enc.id, tx);
      if (appeared.length > 0) return { appeared, invoice: null, fields: fieldsOf(enc), checkIn: null };
      const built = await encounterLines(enc, settings, undefined, tx);
      const fields = await applyReason(tx, enc, targetReason(enc, built), actor);
      // #722: a visit whose procedures bill two services of one group gets no draft here - *Complete visit* is never refused for a
      // billing rule. The visit stays *Not invoiced*, and the refusal is given when the desk asks for the invoice.
      const clash = await visitGroupClash(tx, { id: '', encounter_id: enc.id }, built.lines, actor.organization_id);
      if (clash) logger.info('billing: automatic draft skipped, two procedures of one exclusive group', { encounter_id: enc.id, ...clash });
      // R1-R2 (owner decision 2026-10-08): nothing to bill → no draft (no empty invoice waits to be issued or cancelled).
      const invoice = !clash && hasInvoiceLines(built) ? await writeDraft(tx, base, snapshot, built.lines) : null;
      const none: repo.VisitInvoice[] = [];
      return { appeared: none, invoice, fields, checkIn: built.checkIn };
    });
    if (outcome.appeared.length > 0) return completionFor(enc, outcome.appeared, actor);
    if (outcome.invoice) await recordCreate(outcome.invoice, actor, NO_META);
    // 037 (rule 29): with nothing else to bill, the check-in invoice stands for the visit.
    return completionOf(outcome.fields, outcome.invoice ?? outcome.checkIn);
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    // A *Create invoice* (052: or a *Send bill*) raced the completion: the draft index let one through; the completion answers with it.
    const live = await repo.findDraftByEncounter(enc.id);
    if (!live) throw error;
    return completionOf(fieldsOf(enc), live);
  }
};

/**
 * Re-completion with a live draft (R5): a draft holding only the visit's own lines that would now have nothing to bill is cancelled
 * with `invoice.nothing_to_bill` (it never had a number) and the visit takes its reason; any other draft is refreshed and kept.
 */
const redoDraft = async (enc: repo.BillingEncounter, draft: { id: string; branch_id: string; status: string }, actor: Actor): Promise<CompletionBilling> => {
  const settings = await settingsOrThrow(actor.organization_id);
  const outcome = await repo.transaction(async (tx) => {
    // Audit A1: the visit row first - the order of a *Cancel visit* and a send (encounter, the visit's invoices, the patient's billing lock).
    await repo.lockEncounterStatus(tx, enc.id);
    const locked = await repo.lock(tx, draft.id, actor.organization_id);
    const none: repo.VisitInvoice[] = [];
    if (!locked || locked.status !== 'draft') return { skipped: false, cancelled: false, live: false, fields: fieldsOf(enc), checkIn: null, others: none };
    await repo.lockPatientBilling(tx, enc.patient_id);
    const items = await repo.findItems(tx, draft.id);
    const built = await encounterLines(enc, settings, draft.id, tx);
    // 052 (MVP v1.50 §12 rules 27, 39): the reason is worked out over all of the visit's own invoices — a supplementary draft's issued
    // first invoice bills the visit, it is not "billed elsewhere" (a covered-by-plan or free-follow-up reason would be wrong).
    const others = (await repo.findVisitInvoices(enc.id, tx)).filter((i) => i.id !== draft.id);
    const ownBuilt = others.length > 0 ? await encounterLines(enc, settings, [draft.id, ...others.map((i) => i.id)], tx) : built;
    const fields = await applyReason(tx, enc, targetReason(enc, ownBuilt), actor);
    // #722: a re-completion whose procedures now bill two services of one group keeps the draft it has rather than rebuilding it
    // into both - *Complete visit* is never refused for a billing rule. The refresh the desk asks for is where the refusal lands.
    const clash = await visitGroupClash(tx, { id: draft.id, encounter_id: enc.id }, built.lines, actor.organization_id, items.filter(isVisitOwnLine).map((i) => i.id));
    if (clash) return { skipped: true, cancelled: false, live: true, fields, checkIn: built.checkIn, others };
    if (!hasInvoiceLines(built) && items.every(isVisitOwnLine)) {
      await repo.updateInvoice(tx, draft.id, { status: 'cancelled', cancelled_at: new Date(), cancelled_by: actor.id, cancellation_reason: NOTHING_TO_BILL_REASON });
      return { skipped: false, cancelled: true, live: false, fields, checkIn: built.checkIn, others };
    }
    return { skipped: false, cancelled: false, live: true, fields, checkIn: built.checkIn, others };
  });
  // #722: the draft was kept because rebuilding it would bill two services of one group. It is answered with as it stands, and the
  // refresh is not run: the refusal belongs to the refresh the desk asks for, not to the completion.
  if (outcome.skipped) return completionOf(outcome.fields, draft);
  if (outcome.cancelled) {
    void recordInvoice(
      'update',
      draft,
      { status: { before: 'draft', after: 'cancelled' }, cancellation_reason: { before: null, after: NOTHING_TO_BILL_REASON } },
      actor,
      NO_META
    );
    // 052: the visit's other live invoices (a supplementary draft emptied) still stand for it; else the check-in invoice (rule 29).
    return completionOf(outcome.fields, shownInvoice(outcome.others) ?? outcome.checkIn);
  }
  if (!outcome.live) {
    // Issued (or cancelled) by someone else in the meantime. 052 (rule 39): issued as the visit closed — work added after the bill
    // was sent goes on a supplementary draft; otherwise answer with whatever stands for the visit now.
    const invoices = await repo.findVisitInvoices(enc.id);
    if (invoices.length > 0 && !invoices.some((i) => i.status === 'draft')) return supplementOnCompletion(enc, invoices, actor);
    const live = shownInvoice(invoices);
    return completionOf(outcome.fields, live ?? (enc.appointment_id ? await repo.findLiveByAppointment(enc.appointment_id) : null));
  }
  await refreshInvoice(draft.id, actor, NO_META);
  return completionOf(outcome.fields, draft);
};

/**
 * 052 (MVP v1.50 §12 rule 39): a completion while every live invoice of the visit is issued — the completed work on none of them
 * goes on a supplementary draft (no consultation line), billed by the route of the newest invoice; with nothing new they are left
 * alone (rule 20: a credit note corrects an issued invoice). The rule-27 reason is worked out as before, over the visit's own
 * invoices. An inactive or deceased patient's visit gets no draft.
 */
const supplementOnCompletion = async (enc: repo.BillingEncounter, invoices: repo.VisitInvoice[], actor: Actor): Promise<CompletionBilling> => {
  const settings = await settingsOrThrow(actor.organization_id);
  const patient = await repo.findPatient(enc.patient_id, actor.organization_id);
  const day = isoDate(enc.encounter_date);
  const snapshot = patient && patient.status === 'active' ? await snapshotOn(patient, actor.organization_id, day, settings, invoices[0].bill_as) : null;
  const base: Base = { organization_id: actor.organization_id, branch_id: enc.branch_id, patient_id: enc.patient_id, encounter_id: enc.id, treatment_plan_id: null, invoice_date: day, created_by: actor.id };
  try {
    const outcome = await repo.transaction(async (tx) => {
      // Audit A1: the visit row first - the order of a *Cancel visit* and a send (encounter, the visit's invoices, the patient's billing lock).
      await repo.lockEncounterStatus(tx, enc.id);
      await repo.lockPatientBilling(tx, enc.patient_id);
      const fields = await applyReason(tx, enc, targetReason(enc, await encounterLines(enc, settings, invoices.map((i) => i.id), tx)), actor);
      if (!snapshot) return { invoice: null, fields };
      const built = await encounterLines(enc, settings, undefined, tx);
      const clash = await visitGroupClash(tx, { id: '', encounter_id: enc.id }, built.lines, actor.organization_id);
      return { invoice: !clash && hasInvoiceLines(built) ? await writeDraft(tx, base, snapshot, built.lines) : null, fields };
    });
    if (outcome.invoice) await recordCreate(outcome.invoice, actor, NO_META, { supplementary: { before: null, after: true } });
    return completionOf(outcome.fields, outcome.invoice ?? shownInvoice(invoices));
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    // A *Send bill* or *Create invoice* raced the completion: the draft index let one through; the completion answers with it.
    const live = await repo.findDraftByEncounter(enc.id);
    if (!live) throw error;
    return completionOf(fieldsOf(enc), live);
  }
};

/**
 * The `onEncounterCompleted` handler (R4; MVP v1.17 §12 rules 13 and 27): the visit's draft when it has something to bill —
 * created, refreshed or, when a re-completion left it with nothing to bill, cancelled — otherwise its no-charge reason. An issued
 * invoice is left alone (a credit note corrects it). A visit of an inactive or deceased patient gets no draft. 052 (MVP v1.50 §12
 * rules 13, 38–39, *Close visit*): a draft sent while the visit was open is refreshed with its route kept; with only issued invoices
 * the unbilled work goes on a supplementary draft.
 */
/** 060: what the patient owes on invoices other than the arrival's own appointment's (the check-in invoice is not "from before"). */
export const owingOnArrival = async (a: { organization_id: string; patient_id: string; appointment_id: string }) => {
  const rows = (await repo.findOutstanding(a.patient_id, a.organization_id)).filter((r) => r.appointment_id !== a.appointment_id);
  const units = rows.reduce((sum, r) => sum + toUnits(r.patient_balance.toString()), 0);
  if (units <= 0) return null;
  return { amount: fromUnits(units), currency: (await repo.organizationCurrency(a.organization_id)) ?? '' };
};

export const draftOnCompletion = async (encounterId: string, actor: Actor): Promise<CompletionBilling | null> => {
  const enc = await repo.findEncounter(encounterId, actor.organization_id);
  if (!enc) return null;
  const billing = await completionFor(enc, await repo.findVisitInvoices(enc.id), actor);
  if (billing.invoice_id) await announceBill('visit_closed_due', billing.invoice_id, actor.organization_id, enc);
  return billing;
};

/**
 * 060 (MVP v1.60 §12 rule 40): tells the desk (through the `shared/billing-events` seam, after the write committed) that a visit's
 * invoice has something for the patient to pay — a draft to issue, or an issued invoice with a patient balance. Nothing to pay,
 * nothing said. Never fails the caller.
 */
const announceBill = async (kind: BillEventKind, invoice_id: string, organization_id: string, enc: { branch_id: string; patient_id: string; provider_id: string }) => {
  try {
    const row = await repo.findDetail(invoice_id, organization_id);
    if (!row) return;
    const full = presentDetail(row, 'all');
    const due = full.status === 'draft' ? full.patient_total : full.patient_balance;
    if (toUnits(due) <= 0) return;
    void emitBillEvent({
      kind, organization_id: row.organization_id, branch_id: enc.branch_id, patient_id: enc.patient_id, invoice_id,
      appointment_id: row.appointment_id ?? null, provider_id: full.provider?.id ?? null, amount: due, currency: full.currency, invoice_number: full.invoice_number,
    });
  } catch {
    // an alert is never worth failing a completion
  }
};

/** 052: the completion's path for the visit's live invoices — refresh its draft, make the first one, or a supplementary one. */
const completionFor = (enc: repo.BillingEncounter, invoices: repo.VisitInvoice[], actor: Actor): Promise<CompletionBilling> => {
  const draft = invoices.find((i) => i.status === 'draft');
  if (draft) return redoDraft(enc, draft, actor);
  if (invoices.length === 0) return draftOrReason(enc, actor);
  return supplementOnCompletion(enc, invoices, actor);
};

/**
 * `POST /encounters/:id/no-charge` (rule 27, R7): a person waives a completed visit that has no live invoice, with a note. Recorded
 * by the audit middleware as one update of the encounter — the no-charge columns before and after.
 */
export const waiveVisit = async (encounterId: string, note: string, actor: Actor) => {
  if (CARE_EPISODE_POLICY_MODE === 'strict') throw conflict('billing.financial_approval_required');
  const enc = await repo.findEncounter(encounterId, actor.organization_id);
  if (!enc) throw notFound('errors.encounter_not_found');
  if (enc.status !== 'completed') throw conflict('invoice.encounter_not_completed');
  const row = await repo.transaction(async (tx) => {
    // Audit A1: the visit row first (encounter, the visit's invoices, the patient's billing lock) - the order of the completion's draft
    // transaction, so a waiver and a just-closed visit's draft cannot deadlock; the status is checked again under the lock.
    if ((await repo.lockEncounterStatus(tx, enc.id)) !== 'completed') throw conflict('invoice.encounter_not_completed');
    // Under the patient's billing lock, as drafts are made: no draft can appear between the check and the waiver. 052: any live
    // invoice of the visit (a draft, its first or a supplementary one) refuses the waiver.
    await repo.lockPatientBilling(tx, enc.patient_id);
    if ((await repo.findVisitInvoices(enc.id, tx)).length > 0) throw conflict('invoice.visit_has_invoice');
    const before = { no_charge_reason: enc.no_charge_reason, no_charge_note: enc.no_charge_note, no_charge_by: enc.no_charge_by, no_charge_at: enc.no_charge_at };
    const row = await repo.setNoCharge(tx, enc.id, { no_charge_reason: 'waived', no_charge_note: note, no_charge_by: actor.id, no_charge_at: new Date() });
    await auditService.recordWithin(tx, { organization_id: actor.organization_id, branch_id: enc.branch_id, user_id: actor.id,
      action: 'update', entity_type: 'encounter', entity_id: enc.id, description: 'visit marked no charge',
      changes: auditService.diff(before, { no_charge_reason: row.no_charge_reason, no_charge_note: row.no_charge_note, no_charge_by: row.no_charge_by, no_charge_at: row.no_charge_at }) });
    return row;
  });
  return { ...row, billing_state: billingStateOf(null, row.no_charge_reason) };
};

/** One visit's live invoices from a board read, newest first. */
const byEncounter = (rows: repo.VisitInvoice[]) => {
  const out = new Map<string, repo.VisitInvoice[]>();
  for (const r of rows) if (r.encounter_id) out.set(r.encounter_id, [...(out.get(r.encounter_id) ?? []), r]);
  return out;
};

/**
 * The Today board's `billing_state` of completed visits (R9), with the covering invoice of a *Covered by plan* visit — the first
 * live invoice that bills any of its procedures, directly or through a plan invoice of their planned chain. 052: the invoice a visit
 * shows among several (`shownInvoice`).
 */
export const todayBillingStates = async (encounterIds: string[]) => {
  const [rows, live] = await Promise.all([repo.findBillingStates(encounterIds), repo.findLiveByEncounters(encounterIds)]);
  const liveBy = new Map([...byEncounter(live)].flatMap(([id, list]) => {
    const shown = shownInvoice(list);
    return shown ? [[id, shown] as const] : [];
  }));
  // 037 (rule 29): a visit without a live invoice of its own is billed by its appointment's check-in invoice, when there is one.
  const checkIns = await repo.findLiveByAppointments(rows.flatMap((r) => (r.appointment_id && !liveBy.has(r.id) ? [r.appointment_id] : [])));
  const checkInBy = new Map(checkIns.map((r) => [r.appointment_id as string, r]));
  const out = new Map<string, VisitBillingState>();
  for (const r of rows) {
    if (r.status !== 'completed') continue;
    const state = billingStateOf(liveBy.get(r.id) ?? (r.appointment_id ? checkInBy.get(r.appointment_id) : undefined) ?? null, r.no_charge_reason);
    if (state.reason === 'covered_by_plan') {
      const chains = await repo.findPlannedChains(r.procedures.map((p) => p.planned_procedure_id).filter((id): id is string => !!id));
      const covering = await repo.findCoveringInvoiceId(r.procedures.map((p) => p.id), [...new Set([...chains.values()].flat())]);
      if (covering) state.plan_invoice_id = covering;
    }
    out.set(r.id, state);
  }
  return out;
};

export interface ItemInput {
  description?: string;
  quantity?: number;
  unit_price?: number | string;
  discount?: number | string;
  line_kind?: LineKindValue;
  service_id?: string | null;
  tooth_number?: number | null;
  vat_exempt?: boolean;
}

type LineService = Awaited<ReturnType<typeof repo.findServices>>[number];

/** A client's line as a stored one: a price-list service supplies the missing description, price, kind and VAT flag. */
const lineFromInput = async (input: ItemInput, organization_id: string, base?: repo.InvoiceItemRow): Promise<{ line: NewLine; service?: LineService }> => {
  const serviceId = input.service_id !== undefined ? input.service_id : (base?.service_id ?? null);
  const service = serviceId ? (await repo.findServices([serviceId], organization_id))[0] : undefined;
  if (serviceId && !service) throw fieldError('service_id', 'service.not_found');
  // Owner decision 2026-12-24 (the dental catalogue's overlaps): a service that is not active is not billable. The price list
  // keeps a retired service out of the picker, but the picker is not the rule - a request that names its id is refused here.
  // A line that already carries its own service stays editable, so only naming a different inactive service is refused.
  if (service && service.status !== 'active' && serviceId !== base?.service_id) throw fieldError('service_id', 'billing.service_inactive');
  const description = input.description?.trim() || base?.description || service?.name || '';
  if (!description) throw fieldError('description', 'validation.required');
  const unit_price = input.unit_price ?? base?.unit_price.toString() ?? service?.default_price.toString() ?? 0;
  const line: NewLine = {
    service_id: serviceId,
    procedure_id: base?.procedure_id ?? null,
    planned_procedure_id: base?.planned_procedure_id ?? null,
    line_kind: input.line_kind ?? base?.line_kind ?? service?.line_kind ?? 'procedure',
    description,
    quantity: input.quantity ?? base?.quantity ?? 1,
    unit_price: money(unit_price),
    discount: money(input.discount ?? base?.discount.toString() ?? 0),
    tooth_number: input.tooth_number !== undefined ? input.tooth_number : (base?.tooth_number ?? null),
    // 061 (owner decision 2026-10-31): a service line's tax follows its service — what the request sent is ignored; a line without one keeps its own flag.
    vat_exempt: service ? service.vat_exempt : (input.vat_exempt ?? base?.vat_exempt ?? false),
  };
  assertDiscount(line);
  return { line, service };
};

/**
 * Owner decision 2026-12-24 (the dental catalogue's overlaps): two services of one exclusive group are one clinical choice -
 * the two sedation levels are the case it was written for - so a bill takes one service from each group. The group
 * lives on the service (`services.exclusive_group`), not as a list of codes here, so a clinic that bills two of them together
 * changes the service rather than the code.
 *
 * #734 (owner decision 2026-12-25): the rule was written for a visit's bill and the plan's invoice asked no group at all, so a
 * plan that planned both sedations billed both while adding either of them to that same draft by hand was refused. The owner
 * decided the bill is the same document whichever door the line came through, so the rule is read on every invoice a line can
 * arrive on: a manual draft (`addItem`, `updateItem`, `createManual`), a visit's own draft (#722, `visitGroupClash`) and a
 * plan's invoice (#734, `planGroupClash`).
 *
 * It is enforced here, at billing, and deliberately not on the plan item: a plan is a clinical document the doctor writes, the
 * two alternatives are what the chair decides between, and refusing the second item would block treatment planning at the point
 * of care. Billing is also the only place the refusal reaches the person who has to act on it. Do not move this guard back to
 * the plan-item write. Each invoice is its own bill, so a plan may bill one half on one invoice and the other on a later one.
 */
const exclusiveClash = (
  group: string | null | undefined,
  lines: { id: string; service: { name: string; exclusive_group: string | null } | null }[],
  excludeItemId?: string,
) => (group ? lines.find((line) => line.id !== excludeItemId && line.service?.exclusive_group === group) : undefined);

const exclusiveRefusal = (name: string) =>
  new AppError(409, 'billing.service_exclusive', [{ field: 'service_id', key: 'billing.service_exclusive' }], { name });

/**
 * The visit already bills another service of this group: refused inside the draft's own transaction. It holds under concurrency
 * because of two things it does not do itself, and a change to either reopens #708: `invoices_encounter_draft_key` (a partial
 * unique index on `invoices.encounter_id` where the status is draft) leaves a visit one draft, and `onDraft` holds that row with
 * `FOR UPDATE` before this runs - so the two adds that can exist are two adds to one draft, and they queue on that row.
 * `tests/billing/service-billable-guard.test.ts` fires them at each other and fails if either goes.
 */
const assertExclusiveGroupFree = async (
  tx: repo.Tx, invoice: { id: string; encounter_id: string | null }, service: LineService | undefined, excludeItemId?: string,
) => {
  if (!service?.exclusive_group) return;
  const clash = exclusiveClash(service.exclusive_group, await repo.findExclusiveGroupLines(tx, invoice), excludeItemId);
  if (clash) throw exclusiveRefusal(clash.service?.name ?? service.name);
};

/** The same rule over the lines of one request, before the invoice exists. */
const assertOnePerExclusiveGroup = (resolved: { line: NewLine; service?: LineService }[]) => {
  const seen = new Map<string, string>();
  for (const { service } of resolved) {
    if (!service?.exclusive_group) continue;
    const first = seen.get(service.exclusive_group);
    if (first) throw exclusiveRefusal(first);
    seen.set(service.exclusive_group, service.name);
  }
};

/** The two plan items of one exclusive group that a plan's invoice would bill, in the order the plan records them. */
interface PlanGroupClash {
  group: string;
  first: string;
  second: string;
}

/**
 * #734: the same rule over the lines a plan's invoice is about to carry. `invoiceForPlan` builds them from the plan's planned
 * procedures and asked no group, so a plan whose two items named IV Sedation and Moderate Sedation billed both. Read over the
 * lines this invoice would carry only: a plan's phases are billed by separate invoices, each its own bill, so a phase that
 * bills one half is not refused for what another phase bills. `services` is the list the lines were priced from, so the group
 * is read from the same row the line took its kind and VAT flag from. Names the plan item (what the invoice line would say),
 * because that is the row the desk can change or cancel.
 */
const planGroupClash = (lines: NewLine[], services: LineService[]): PlanGroupClash | null => {
  const byId = new Map(services.map((s) => [s.id, s]));
  const seen = new Map<string, string>();
  for (const line of lines) {
    const service = line.service_id ? byId.get(line.service_id) : undefined;
    const group = service?.exclusive_group;
    if (!group) continue;
    const name = line.description || service?.name || '';
    const first = seen.get(group);
    if (first) return { group, first, second: name };
    seen.set(group, name);
  }
  return null;
};

/**
 * #734: the refusal names the group, both items, and the way out. The way out is the one the code makes honest: the plan is
 * untouched, so the desk either bills the item the visit actually used (`scope: items`) or changes the plan, and creates the
 * invoice again. Nothing is written by the refused request.
 */
const planGroupRefusal = (clash: PlanGroupClash) =>
  new AppError(409, 'billing.service_exclusive_plan', [{ field: 'planned_procedure_ids', key: 'billing.service_exclusive_plan' }], { ...clash });

/** The two services of one exclusive group that a visit's draft would bill, in the order the visit recorded them. */
interface VisitGroupClash {
  first: string;
  second: string;
}

/**
 * #722: the visit's own draft is built from its completed procedures (`encounterLines`) and asked no group, so a completed visit
 * whose two procedures named IV Sedation and Moderate Sedation billed both — at the completion's draft, at
 * `POST /encounters/:id/invoice` and at a refresh. This is the same rule `assertExclusiveGroupFree` applies to a manual line,
 * read over the lines the visit itself puts on its invoice: they must not hold two services of one group between them, and none
 * of them may join a line the draft keeps or the visit's other live invoices already carry. `exceptItemIds` are the visit's own
 * lines a rebuild replaces (they are about to go, so they do not count). Runs inside the caller's transaction, after
 * `repo.lockPatientBilling`.
 */
const visitGroupClash = async (
  tx: repo.Tx, invoice: { id: string; encounter_id: string | null }, lines: NewLine[], organization_id: string, exceptItemIds: string[] = [],
): Promise<VisitGroupClash | null> => {
  const ids = [...new Set(lines.map((l) => l.service_id).filter((id): id is string => !!id))];
  if (ids.length === 0) return null;
  const services = new Map((await repo.findServicesTx(tx, ids, organization_id)).map((s) => [s.id, s]));
  const named = (serviceId: string | null, fallback: string) => (serviceId ? services.get(serviceId)?.name ?? fallback : fallback);
  const seen = new Map<string, string>();
  for (const line of lines) {
    const group = line.service_id ? services.get(line.service_id)?.exclusive_group : null;
    if (!group) continue;
    const first = seen.get(group);
    if (first) return { first, second: named(line.service_id, line.description) };
    seen.set(group, named(line.service_id, line.description));
  }
  const existing = (await repo.findExclusiveGroupLines(tx, invoice)).filter((line) => !exceptItemIds.includes(line.id));
  for (const [group, name] of seen) {
    const clash = existing.find((line) => line.service?.exclusive_group === group);
    if (clash) return { first: clash.service?.name ?? name, second: name };
  }
  return null;
};

/**
 * #722: the refusal names both services and the way out of it. The way out is the only one the code makes honest — the draft's
 * lines are the visit's procedures, so the record has to change: reopen the visit, remove or change one procedure, complete it
 * again. A completed visit's procedures are `assertEditable`-locked, and reopening needs `encounters:update` (the visit's doctor,
 * an owner or an admin), which is why the message says who rather than leaving the desk stuck.
 */
const visitGroupRefusal = (clash: VisitGroupClash) =>
  new AppError(409, 'billing.service_exclusive_visit', [{ field: 'procedures', key: 'billing.service_exclusive_visit' }], { ...clash });

/** `POST /invoices`: a manual draft for a patient, priced on today's coverage. The audit middleware records the create. */
export const createManual = async (body: { patient_id: string; items?: ItemInput[]; notes?: string | null }, actor: Actor) => {
  await assertMayDiscountLines(body.items ?? [], actor);
  const patient = await requireActivePatient(body.patient_id, actor.organization_id);
  const settings = await settingsOrThrow(actor.organization_id);
  const day = nowInZone(settings.timezone).date;
  const resolved = await Promise.all((body.items ?? []).map((item) => lineFromInput(item, actor.organization_id)));
  const lines = resolved.map(({ line }) => line);
  for (const line of lines) await assertMayAddAtPrice(line, actor);
  assertOnePerExclusiveGroup(resolved);
  const snapshot = await snapshotOn(patient, actor.organization_id, day, settings);
  const invoice = await persistDraft(
    // 047 (MVP v1.45 §6 rule 35): made in the member's active branch (was the patient's home branch — the same in a one-branch clinic).
    { organization_id: actor.organization_id, branch_id: invoiceBranch(patient.branch_id, actor), patient_id: patient.id, encounter_id: null, treatment_plan_id: null, invoice_date: day, created_by: actor.id, notes: body.notes ?? null },
    snapshot,
    async () => lines
  );
  return detailOf(invoice.id, actor.organization_id, 'all');
};

// ---- reading -------------------------------------------------------------------------------------------------------

const isoOrNull = (d: Date | null) => (d ? isoDate(d) : null);
const moneyOf = (d: { toString(): string }) => money(d.toString());

/** A stored decimal as a 2-decimal money string. */
export const moneyString = moneyOf;
const numOrNull = (d: { toString(): string } | null) => (d === null ? null : Number(d.toString()));

const patientRef = (p: repo.InvoiceListRow['patient']) => ({ ...personRef(p), patient_number: p.patient_number });

const einvoiceStatusOf = (documents: { status: string }[]): 'none' | 'pending' | 'reported' | 'cleared' | 'rejected' => {
  if (documents.length === 0) return 'none';
  for (const state of ['rejected', 'pending', 'reported'] as const) if (documents.some((d) => d.status === state)) return state;
  return 'cleared';
};

const summaryOf = (r: repo.InvoiceListRow) => ({
  id: r.id,
  invoice_number: r.invoice_number,
  invoice_date: isoDate(r.invoice_date),
  due_date: isoOrNull(r.due_date),
  status: r.status,
  patient: patientRef(r.patient),
  encounter_id: r.encounter_id,
  treatment_plan_id: r.treatment_plan_id,
  // 037 (MVP v1.33 §12 rule 28): a check-in invoice's appointment — the consultation paid at reception.
  visit_date: r.encounter ? isoDate(r.encounter.encounter_date) : null,
  issued_at: r.issued_at,
  appointment_id: r.appointment_id,
  appointment: r.appointment ? { id: r.appointment.id, start_time: r.appointment.start_time } : null,
  // Classified invoices use the immutable financial snapshot; source-NULL historical rows preserve legacy precedence.
  provider: r.financial_provider_source !== null
    ? r.financial_provider ? personRef(r.financial_provider) : null
    : r.encounter
      ? personRef(r.encounter.provider)
      : r.treatment_plan
        ? personRef(r.treatment_plan.provider)
        : r.appointment
          ? personRef(r.appointment.provider)
          : null,
  insurance_company: r.insurance_company,
  file_type: r.file_type,
  paid_amount: moneyOf(r.paid_amount),
  total: moneyOf(r.total),
  patient_total: moneyOf(r.patient_total),
  insurer_total: moneyOf(r.insurer_total),
  patient_balance: moneyOf(r.patient_balance),
  insurer_balance: moneyOf(r.insurer_balance),
  // 063: the worst state of the invoice's e-invoice documents - rejected first, then pending, else delivered; `none` without any.
  einvoice_status: einvoiceStatusOf(r.einvoice_documents),
});

export const presentItem = (i: repo.InvoiceItemRow) => ({
  id: i.id,
  invoice_id: i.invoice_id,
  service_id: i.service_id,
  procedure_id: i.procedure_id,
  planned_procedure_id: i.planned_procedure_id,
  line_kind: i.line_kind,
  description: i.description,
  quantity: i.quantity,
  unit_price: moneyOf(i.unit_price),
  discount: moneyOf(i.discount),
  total: moneyOf(i.total),
  tooth_number: i.tooth_number,
  vat_exempt: i.vat_exempt,
  patient_share: moneyOf(i.patient_share),
  insurer_share: moneyOf(i.insurer_share),
  patient_tax: moneyOf(i.patient_tax),
  insurer_tax: moneyOf(i.insurer_tax),
  created_at: i.created_at,
});

export const presentCreditNote = (c: repo.CreditNoteRow) => ({
  id: c.id,
  invoice_id: c.invoice_id,
  credit_number: c.credit_number,
  reason: c.reason,
  procedure_id: c.procedure_id,
  invoice_item_id: c.invoice_item_id,
  settlement_id: c.settlement_id,
  patient_amount: moneyOf(c.patient_amount),
  insurer_amount: moneyOf(c.insurer_amount),
  patient_tax: moneyOf(c.patient_tax),
  insurer_tax: moneyOf(c.insurer_tax),
  created_by: c.created_by,
  created_at: c.created_at,
  // 063: a Phase 1 credit note (no signed document) carries its own seller and basic QR, fixed at issue.
  einvoice_phase1: c.einvoice_seller && c.einvoice_qr ? { seller: c.einvoice_seller as unknown as EInvoiceSeller, qr: c.einvoice_qr } : null,
});

/** What was refunded of a payment so far (its linked refund rows), as money — the refundable amount is its amount less this. */
export const refundedOf = (refunds: { amount: { toString(): string } }[]) => fromUnits(refunds.reduce((sum, r) => sum + toUnits(r.amount.toString()), 0));

/** Computed warnings (rule 16, rule 15): the expired card is billed as cash; a missing nationality means VAT is charged. */
const warningsOf = (r: repo.InvoiceDetailRow): string[] => {
  const warnings: string[] = [];
  if (r.coverage_expired) warnings.push('billing.card_expired');
  if (r.status === 'draft' && r.organization.vat_exempt_citizens && !r.patient.nationality && Number(r.vat_rate) > 0) warnings.push('billing.no_nationality');
  return warnings;
};

const presentDetail = (r: repo.InvoiceDetailRow, scope: Scope) => ({
  ...summaryOf(r),
  // `visit_category` names the consultation line in the interface language (the stored description is English).
  encounter: r.encounter
    ? { id: r.encounter.id, encounter_number: r.encounter.encounter_number, encounter_date: isoDate(r.encounter.encounter_date), visit_category: r.encounter.visit_category, status: r.encounter.status }
    : null,
  currency: r.organization.currency,
  // 079 (stale writes): the row's version, and the value a client sends back as `expected_updated_at`. Without it in the payload the draft guard
  // could only ever be told a version the client had no way to read.
  updated_at: r.updated_at,
  // 052 (MVP v1.50 §12 rule 16): the route — `cash` = billed as cash whatever coverage is on file.
  bill_as: r.bill_as,
  discount_pct: numOrNull(r.discount_pct),
  copay_pct: numOrNull(r.copay_pct),
  medication_copay_pct: numOrNull(r.medication_copay_pct),
  coverage_expired: r.coverage_expired,
  vat_rate: Number(r.vat_rate.toString()).toFixed(2), // a percentage: two decimals whatever the currency (045)
  vat_exempt_reason: r.vat_exempt_reason,
  discount_amount: moneyOf(r.discount_amount),
  discount_type: r.discount_type,
  subtotal: moneyOf(r.subtotal),
  tax_amount: moneyOf(r.tax_amount),
  patient_paid: moneyOf(r.patient_paid),
  insurer_paid: moneyOf(r.insurer_paid),
  credit_patient: moneyOf(r.credit_patient),
  credit_insurer: moneyOf(r.credit_insurer),
  balance: moneyOf(r.balance),
  issued_at: r.issued_at,
  cancelled_at: r.cancelled_at,
  cancellation_reason: r.cancellation_reason,
  notes: r.notes,
  created_at: r.created_at,
  items: r.items.map(presentItem),
  warnings: warningsOf(r),
  // A doctor sees totals, never the money that moved.
  payments:
    scope === 'summary'
      ? []
      : r.payments.map((p) => ({
          id: p.id, payment_number: p.payment_number, kind: p.kind, refund_of_payment_id: p.refund_of_payment_id, amount: moneyOf(p.amount), payment_method: p.payment_method,
          payment_date: isoDate(p.payment_date), reference_number: p.reference_number, notes: p.notes,
          refund_reason: p.refund_reason, refund_kind: p.refund_kind, settlement_id: p.settlement_id,
          status: p.status, received_by: p.received_by, created_at: p.created_at,
          refunded: refundedOf(p.refunds),
          // 062 FR-011: what the patient owed right after THIS payment - the ticket's own figure (shared/payment-standing.ts), so a receipt reprint matches the ticket and never moves
          balance_after: fromUnits(standingWith({
            patientTotal: r.patient_total, payments: r.payments, credits: r.credit_notes, paymentId: p.id, at: p.created_at,
            applications: { received: r.credit_received, sent: r.credit_sent },
          }).remaining),
          // 052 (MVP v1.50 §12 rule 35): *Received by* — who recorded it, by name and employee number.
          received_by_user: { ...personRef(p.receiver), employee_number: p.receiver.employee_number },
        })),
  credit_notes:
    scope === 'summary'
      ? []
      : r.credit_notes.map(presentCreditNote),
});

export type InvoiceDetail = ReturnType<typeof presentDetail>;

const detailOf = async (id: string, organization_id: string, scope: Scope, actor?: Actor) => {
  await markOverdue(organization_id);
  const row = await repo.findDetail(id, organization_id);
  if (!row) throw notFound('billing.invoice_not_found');
  // A doctor reaches only the invoices attributed to them (037, rule 31: their visits', plans' and check-ins'); anyone else's is simply
  // not found.
  const attributed = row.financial_provider_source !== null
    ? row.financial_provider_id
    : row.encounter ? row.encounter.provider_id : row.treatment_plan ? row.treatment_plan.provider_id : (row.appointment?.provider_id ?? null);
  if (scope === 'summary' && (!actor || attributed !== actor.id)) throw notFound('billing.invoice_not_found');
  const reception = row.encounter_id ? await repo.findReceptionInvoiceForEncounter(row.encounter_id, organization_id) : null;
  const detail = {
    ...presentDetail(row, scope),
    consultation_invoice: reception && reception.id !== row.id ? {
      id: reception.id, invoice_number: reception.invoice_number, status: reception.status,
      total: moneyOf(reception.total), patient_balance: moneyOf(reception.patient_balance),
      patient_paid: scope === 'all' ? moneyOf(reception.patient_paid) : null,
    } : null,
  };
  // 063: the e-invoice block (mode + documents without content) for those who see the whole invoice; a doctor's summary view gets none.
  if (scope !== 'all') return { ...detail, credit_applications: [], einvoice: null };
  const branches = allowedBranchIds();
  const credit_applications = (await applicationsFor(organization_id, [id])).map((row) => presentApplication(row, branches));
  // A Phase 1 invoice has no signed document: its own seller and basic QR, fixed at issue, are what its print draws.
  const phase1 = row.einvoice_seller && row.einvoice_qr ? { seller: row.einvoice_seller as unknown as EInvoiceSeller, qr: row.einvoice_qr } : null;
  return { ...detail, credit_applications, einvoice: { mode: row.einvoice_mode, documents: await runDocumentsOf(organization_id, id), phase1 } };
};

/** `GET /invoices/:id`. */
export const getInvoice = (id: string, actor: Actor, scope: Scope) => detailOf(id, actor.organization_id, scope, actor);

export interface ListQuery {
  status?: string;
  from?: string;
  to?: string;
  patient_id?: string;
  provider_id?: string;
  insurance_company_id?: string;
  /** The invoices of one visit (the visit page asks for its own). */
  encounter_id?: string;
  overdue?: boolean;
  /** 063: `none | pending | reported | cleared | rejected`. */
  einvoice_status?: 'none' | 'pending' | 'reported' | 'cleared' | 'rejected';
  skip?: number;
  take?: number;
}

/** `GET /invoices`. */
export const listInvoices = async (q: ListQuery, actor: Actor, scope: Scope) => {
  await markOverdue(actor.organization_id);
  const filters: repo.ListFilters = {
    organization_id: actor.organization_id,
    status: q.overdue ? 'overdue' : q.status,
    from: q.from ? parseDate(q.from) : undefined,
    to: q.to ? parseDate(q.to) : undefined,
    patient_id: q.patient_id,
    provider_id: q.provider_id,
    insurance_company_id: q.insurance_company_id,
    encounter_id: q.encounter_id,
    einvoice_status: q.einvoice_status,
    own_provider_id: scope === 'summary' ? actor.id : undefined,
    // 047 (MVP v1.45 §6 rule 35): the invoices page is a work list (the member's branches); a patient's invoices are their file.
    branch_ids: q.patient_id ? undefined : allowedBranchIds(),
  };
  const skip = q.skip ?? 0;
  const take = q.take ?? 20;
  const [rows, total] = await Promise.all([repo.findMany(filters, skip, take), repo.count(filters)]);
  const items = rows.map((row) => {
    const collection = scope === 'all' ? row.payments?.[0] : undefined;
    return {
      ...summaryOf(row),
      timezone: row.organization.timezone,
      latest_collection: collection ? {
        id: collection.id,
        number: collection.payment_number,
        recorded_at: collection.created_at,
        collector: personRef(collection.receiver),
      } : null,
    };
  });
  return { items, total, skip, take };
};

// ---- editing a draft -----------------------------------------------------------------------------------------------

/**
 * Visit invoices remain an ordinary team workflow, including after the clinical visit closes.
 * Lock responsibility before the invoice row so a concurrent takeover cannot commit between
 * authorization and a draft edit/issue. Standalone invoices keep their existing grant rules.
 */
const lockInvoiceTeam = async (tx: repo.Tx, id: string, actor: Actor) => {
  if (CARE_EPISODE_POLICY_MODE !== 'strict') return;
  const resolve = () => tx.$queryRaw<Array<{
    episode_id: string | null;
    linked: boolean;
    revision: number | null;
    responsible_provider_id: string | null;
    responsible_receptionist_id: string | null;
  }>>`
    SELECT ce.id AS episode_id,
      (i.encounter_id IS NOT NULL OR i.appointment_id IS NOT NULL OR tp.encounter_id IS NOT NULL) AS linked,
      ce.revision, ce.responsible_provider_id, ce.responsible_receptionist_id
    FROM invoices i
    LEFT JOIN treatment_plans tp ON tp.id = i.treatment_plan_id AND tp.organization_id = i.organization_id
    LEFT JOIN care_episodes ce ON ce.organization_id = i.organization_id
      AND (ce.encounter_id = i.encounter_id OR ce.appointment_id = i.appointment_id OR ce.encounter_id = tp.encounter_id)
    WHERE i.id = ${id}::uuid AND i.organization_id = ${actor.organization_id}::uuid`;
  const before = await resolve();
  if (before.length !== 1) throw notFound('billing.invoice_not_found');
  if (!before[0].linked) return;
  if (!before[0].episode_id) throw conflict('errors.care_episode_assignment_required');
  await lockEpisodeTeamById(tx, before[0].episode_id, before[0].revision, actor);
  const current = await resolve();
  const episode = current[0];
  if (current.length !== 1 || episode.episode_id !== before[0].episode_id || episode.revision !== before[0].revision) throw conflict('errors.stale_update');
};

const lockEpisodeTeamById = async (tx: repo.Tx, episodeId: string, expectedRevision: number | null, actor: Actor) => {
  if (!(await lockCareEpisode(tx, episodeId))) throw conflict('errors.care_episode_assignment_required');
  const current = await tx.careEpisode.findFirst({
    where: { id: episodeId, organization_id: actor.organization_id },
    select: { revision: true, responsible_provider_id: true, responsible_receptionist_id: true },
  });
  if (!current) throw conflict('errors.care_episode_assignment_required');
  if (expectedRevision != null && current.revision !== expectedRevision) throw conflict('errors.stale_update');
  if (current.responsible_provider_id !== actor.id && current.responsible_receptionist_id !== actor.id) throw forbidden('errors.care_episode_not_responsible');
  if (!(await lockActiveEpisodeMember(tx, actor.organization_id, actor.id))) throw conflict('errors.care_episode_assignment_required');
};

/** A check-in invoice has an appointment parent but no invoice row yet, so authorize that parent first. */
const lockEpisodeTeamForParent = async (tx: repo.Tx, parent: { type: 'appointment' | 'encounter'; id: string }, actor: Actor) => {
  if (CARE_EPISODE_POLICY_MODE !== 'strict') return;
  const episode = await tx.careEpisode.findFirst({
    where: parent.type === 'appointment'
      ? { organization_id: actor.organization_id, appointment_id: parent.id }
      : { organization_id: actor.organization_id, encounter_id: parent.id },
    select: { id: true, revision: true },
  });
  if (!episode) throw conflict('errors.care_episode_assignment_required');
  await lockEpisodeTeamById(tx, episode.id, episode.revision, actor);
};

/** Runs `change` on a responsibility-authorized locked draft and re-prices it; any other status answers 409. */
const onDraft = <T>(id: string, actor: Actor, change: (tx: repo.Tx) => Promise<T>) =>
  repo.transaction(async (tx) => {
    await lockInvoiceTeam(tx, id, actor);
    const locked = await repo.lock(tx, id, actor.organization_id);
    // 047 (MVP v1.45 §6 rule 35): money of a branch the member does not work in is not theirs to change.
    if (locked && !worksIn(locked.branch_id)) throw notFound('billing.invoice_not_found');
    if (!locked) throw notFound('billing.invoice_not_found');
    if (locked.status !== 'draft') throw conflict('billing.invoice_not_draft');
    const result = await change(tx);
    await reprice(tx, id);
    return result;
  });

/**
 * 037 (MVP v1.33 §12 rule 30, owner decision D2): the actor's grants that bear on a discount — Invoices Discount to set one, Services
 * Write (who sets the billing settings) to go above the clinic's maximum.
 */
const discountRights = async (actor: Actor) => {
  const grants = (await permissionService.effectivePermissions(actor.id)) ?? [];
  const has = (resource: string, action: string) => grants.some((p) => p.resource === resource && p.action === action);
  return { discount: has('invoices', 'discount'), aboveCap: has('billing_settings', 'write') };
};

/** A line discount the request sets: a new line's above 0, an existing line's other than the stored one. */
const setsLineDiscount = (input: ItemInput, base?: repo.InvoiceItemRow) =>
  input.discount !== undefined && input.discount !== null && toUnits(money(input.discount)) !== (base ? toUnits(base.discount.toString()) : 0);

const assertMayDiscountLines = async (inputs: ItemInput[], actor: Actor, base?: repo.InvoiceItemRow) => {
  if (inputs.some((input) => setsLineDiscount(input, base)) && !(await discountRights(actor)).discount) throw forbidden();
};

/**
 * Audit FIN-06 (owner decision D4, planner rule 2026-11-01): cutting a line's price or quantity, or deleting a line, is a discount of
 * that amount - the same control as a discount. It is measured against the line's REFERENCE price, cumulatively, not against what was
 * stored before: the procedure's price (visit line), the planned item's price (plan line), the consultation fee, a service's default
 * price (manual line with a service). A free-text manual line has no reference - the person typed that price, so changing or deleting
 * it is not a discount and needs no grant. A cut needs Invoices Discount (403 without) and stays within the clinic's maximum
 * percentage of the reference unless the actor sets the maximum (Services Write, 422 `invoice.discount_over_max`).
 * `nextNet` = the line's new amount after its own line discount (minor units); `null` = the line is deleted.
 */
const referenceOf = async (item: repo.InvoiceItemRow, actor: Actor, settings: BillingSettings): Promise<number | null> => {
  if (item.line_kind === 'plan_agreement') return null;
  if (item.procedure_id) {
    const p = await repo.findProcedurePrice(item.procedure_id);
    if (p) return toUnits(p.unit_price.toString()) * p.quantity;
  }
  if (item.planned_procedure_id) {
    const p = await repo.findPlannedPrice(item.planned_procedure_id);
    if (p) return toUnits(p.estimated_price.toString());
  }
  if (item.line_kind === 'consultation') {
    const invoice = await repo.findDetail(item.invoice_id, actor.organization_id);
    if (invoice?.encounter_id) {
      const enc = await repo.findEncounter(invoice.encounter_id, actor.organization_id);
      const fee = enc ? await feeFor(enc.provider, enc.visit_category, settings, enc.appointment_id) : null;
      return fee && fee > 0 ? fee : null;
    }
    if (invoice?.appointment_id) {
      const apt = await repo.findAppointment(invoice.appointment_id, actor.organization_id);
      const fee = apt ? (await checkInFee(apt, settings, isoDate(invoice.invoice_date), actor)).fee : null;
      return fee && fee > 0 ? fee : null;
    }
    return null;
  }
  if (item.service_id) {
    const service = (await repo.findServices([item.service_id], actor.organization_id))[0];
    if (service) return toUnits(service.default_price.toString()) * item.quantity;
  }
  return null;
};

/** A manual line with a service and no procedure, plan or consultation source: something the user added, priced from the catalogue. */
const isManualServiceLine = (item: repo.InvoiceItemRow) => !!item.service_id && !item.procedure_id && !item.planned_procedure_id && item.line_kind !== 'consultation';

/** A reference above 0 and a net below it is a discount of the difference: Invoices Discount, within the maximum unless Services Write. */
const assertWithinDiscount = async (reference: number, net: number, actor: Actor) => {
  if (reference <= 0 || net >= reference) return;
  const rights = await discountRights(actor);
  if (!rights.discount) throw forbidden();
  const settings = await settingsOrThrow(actor.organization_id);
  if (settings.max_discount_pct === null || rights.aboveCap) return;
  const max = Number(settings.max_discount_pct.toString());
  if ((reference - net) * 100 > reference * max) throw new AppError(422, 'invoice.discount_over_max', [{ field: 'unit_price', key: 'invoice.discount_over_max', params: { max } }], { max });
};

/**
 * `next` = the line's new quantity and amount after its own line discount (minor units); `null` = the line is deleted. A manual service
 * line is priced from the catalogue: only a unit price below the service's default counts (its quantity is the user's own, and deleting
 * it only takes the bill back toward what the system built); every other line is held to its source price.
 */
const assertMayCut = async (item: repo.InvoiceItemRow, next: { net: number; quantity: number } | null, actor: Actor) => {
  const currentNet = toUnits(item.total.toString());
  if (next !== null && next.net >= currentNet) return;
  if (isManualServiceLine(item)) {
    if (next === null) return;
    const service = (await repo.findServices([item.service_id as string], actor.organization_id))[0];
    if (service) await assertWithinDiscount(toUnits(service.default_price.toString()) * next.quantity, next.net, actor);
    return;
  }
  const settings = await settingsOrThrow(actor.organization_id);
  const reference = await referenceOf(item, actor, settings);
  if (reference === null) return;
  await assertWithinDiscount(reference, next?.net ?? 0, actor);
};

/** A new line from the catalogue below the service's default price is a discount too (audit FIN-06: add and create). */
const assertMayAddAtPrice = async (line: NewLine, actor: Actor) => {
  if (!line.service_id) return;
  const service = (await repo.findServices([line.service_id], actor.organization_id))[0];
  if (service) await assertWithinDiscount(toUnits(service.default_price.toString()) * line.quantity, toUnits(line.unit_price) * line.quantity - toUnits(line.discount), actor);
};

/**
 * `PUT /invoices/:id` (draft): due date, notes and the invoice discount (patient share only). A percentage above 100 is refused
 * against the discount as it will be stored — the body's type and amount, each falling back to the invoice's own.
 * 037 (rule 30): changing the discount needs Invoices Discount, and stays within the clinic's maximum unless the actor sets it.
 */
export const updateInvoice = async (id: string, body: Record<string, unknown>, actor: Actor) => {
  const rights = await discountRights(actor);
  const settings = await settingsOrThrow(actor.organization_id);
  // 052 (MVP v1.50 §12 rule 16): the desk switches a draft between the patient's coverage and cash — the snapshot is taken again
  // for the new route and the lines re-priced (the audit middleware records the update with the header before and after).
  const route = typeof body.bill_as === 'string' ? await routeSnapshot(id, body.bill_as as BillAs, actor, settings) : null;
  // Multi-device: a draft edited on two machines at once. The writer names the `updated_at` it read; a row that moved since answers 409
  // `errors.stale_write`, which is the same key every other guarded write answers with - the care episode's own `errors.stale_update` is a
  // different sentence about a different table, and the two never share a log line.
  const expected = requiredVersion(body);
  await onDraft(id, actor, async (tx) => {
    const current = await repo.findPlain(tx, id);
    assertCurrent(current.updated_at, expected);
    const data: Record<string, unknown> = route ? { ...snapshotColumns(route) } : {};
    if ('due_date' in body) data.due_date = body.due_date ? parseDate(body.due_date as string) : null;
    if ('notes' in body) data.notes = body.notes ?? null;
    if ('discount_type' in body) data.discount_type = body.discount_type ?? null;
    if ('discount_amount' in body && body.discount_amount !== null) data.discount_amount = money(body.discount_amount as number);
    if (data.discount_type === null) data.discount_amount = zero();
    if (data.discount_amount !== undefined && Number(data.discount_amount) > 0 && data.discount_type === undefined && !current.discount_type) data.discount_type = 'fixed';
    const type = data.discount_type !== undefined ? data.discount_type : current.discount_type;
    const amount = Number(data.discount_amount !== undefined ? data.discount_amount : current.discount_amount.toString());
    // 045 (§12 rule 36): a percentage keeps two decimals whatever the currency (billing applies hundredths of a percent).
    if (type === 'percentage' && (amount > 100 || !hasAtMostDigits(String(amount), 2))) throw fieldError('discount_amount', 'validation.invalid_value');
    const changed = (type ?? null) !== (current.discount_type ?? null) || toUnits(money(amount)) !== toUnits(current.discount_amount.toString());
    if (changed && !rights.discount) throw forbidden();
    if (changed && type && amount > 0 && settings.max_discount_pct !== null && !rights.aboveCap) {
      const max = Number(settings.max_discount_pct.toString());
      const share = (await repo.findItems(tx, id)).reduce((sum, item) => sum + toUnits(item.patient_share.toString()), 0);
      const over = type === 'percentage' ? amount > max : toUnits(money(amount)) * 100 > share * max;
      if (over) throw new AppError(422, 'invoice.discount_over_max', [{ field: 'discount_amount', key: 'invoice.discount_over_max', params: { max } }], { max });
    }
    if (expected ? !(await repo.updateInvoiceIfCurrent(tx, id, expected, data)) : false) throw staleWrite();
    if (!expected) await repo.updateInvoice(tx, id, data);
  });
  return detailOf(id, actor.organization_id, 'all');
};

/** 052 (MVP v1.50 §12 rule 16): a draft's coverage snapshot for another route, on its visit's day (else its invoice date). */
const routeSnapshot = async (id: string, billAs: BillAs, actor: Actor, settings: BillingSettings) => {
  const current = await repo.findDetail(id, actor.organization_id);
  // 047 (MVP v1.45 §6 rule 35): money of a branch the member does not work in is not theirs to change.
  if (!current || !worksIn(current.branch_id)) throw notFound('billing.invoice_not_found');
  if (current.status !== 'draft') throw conflict('billing.invoice_not_draft');
  // 057 (FR-004): a fixed-price plan is billed as cash - a draft holding a plan_agreement line cannot be switched to the coverage.
  if (billAs !== 'cash' && current.items.some((i) => i.line_kind === 'plan_agreement')) throw conflict('plan.agreement_cash_only');
  const patient = await repo.findPatient(current.patient_id, actor.organization_id);
  if (!patient) throw notFound('errors.patient_not_found');
  const day = current.encounter ? isoDate(current.encounter.encounter_date) : isoDate(current.invoice_date);
  return snapshotOn(patient, actor.organization_id, day, settings, billAs);
};

/** `POST /invoices/:id/items`: the new line (the client re-reads the invoice for the totals). */
export const addItem = async (id: string, input: ItemInput, actor: Actor) => {
  await assertMayDiscountLines([input], actor);
  const { line, service } = await lineFromInput(input, actor.organization_id);
  await assertMayAddAtPrice(line, actor);
  const created = await onDraft(id, actor, async (tx) => {
    const invoice = await repo.findPlain(tx, id);
    const header = headerOfInvoice(invoice);
    await assertExclusiveGroupFree(tx, invoice, service);
    return repo.createItem(tx, itemData(id, line, header));
  });
  return presentItem(created);
};

const requireItem = async (itemId: string, organization_id: string) => {
  const item = await repo.findItem(itemId, organization_id);
  if (!item) throw notFound('billing.invoice_item_not_found');
  return item;
};

/**
 * 057 (owner walk 2026-10-31, D1): a `plan_agreement` line is the plan's agreed price being billed - its kind, amount, quantity and
 * discount are fixed by the agreement, so the desk may only reword it (cancel the draft to bill again). Anything else would let a draft
 * leave the cap's count (the line stops being a `plan_agreement` line) and the phase be billed a second time.
 */
const assertAgreementLineUntouched = (item: { line_kind: string; unit_price: { toString(): string }; quantity: number; discount: { toString(): string }; service_id: string | null; tooth_number: number | null }, input: ItemInput) => {
  if (item.line_kind !== 'plan_agreement') return;
  const same = {
    line_kind: input.line_kind === undefined || input.line_kind === item.line_kind,
    unit_price: input.unit_price === undefined || toUnits(money(input.unit_price)) === toUnits(item.unit_price.toString()),
    quantity: input.quantity === undefined || input.quantity === item.quantity,
    discount: input.discount === undefined || toUnits(money(input.discount)) === toUnits(item.discount.toString()),
    service_id: input.service_id === undefined || input.service_id === item.service_id,
    tooth_number: input.tooth_number === undefined || String(input.tooth_number ?? '') === String(item.tooth_number ?? ''),
    vat_exempt: input.vat_exempt === undefined,
  };
  const field = (Object.keys(same) as (keyof typeof same)[]).find((k) => !same[k]);
  if (field) throw new AppError(409, 'plan.agreement_line_locked', [{ field, key: 'plan.agreement_line_locked' }]);
};

/** `PUT /invoice-items/:id`. */
export const updateItem = async (itemId: string, input: ItemInput, actor: Actor) => {
  const item = await requireItem(itemId, actor.organization_id);
  assertAgreementLineUntouched(item, input);
  await assertMayDiscountLines([input], actor, item);
  const { line, service } = await lineFromInput(input, actor.organization_id, item);
  // Audit FIN-06 (D4): a lower price or quantity is a discount; so is taking the VAT off a line (Invoices Discount, no cap).
  // A line that ends as a catalogue line of the user's own (a service, no procedure, plan or consultation source) is held to the NEW service's
  // default price - also when the service was just switched (the old price stays on the line, which is a discount without a grant);
  // every other line is held to its source price, cumulatively.
  if (line.service_id && !item.procedure_id && !item.planned_procedure_id && item.line_kind !== 'consultation') await assertMayAddAtPrice(line, actor);
  else await assertMayCut(item, { net: toUnits(line.unit_price) * line.quantity - toUnits(line.discount), quantity: line.quantity }, actor);
  // Taking the VAT off a line the user priced is a discount; a service line's flag follows its service (061), which is not.
  if (!line.service_id && line.vat_exempt && !item.vat_exempt && !(await discountRights(actor)).discount) throw forbidden();
  await onDraft(item.invoice_id, actor, async (tx) => {
    await assertExclusiveGroupFree(tx, await repo.findPlain(tx, item.invoice_id), service, itemId);
    return repo.updateItem(tx, itemId, {
      service_id: line.service_id, line_kind: line.line_kind, description: line.description, quantity: line.quantity, unit_price: line.unit_price, discount: line.discount,
      tooth_number: line.tooth_number, vat_exempt: line.vat_exempt,
    });
  });
  const after = await repo.findItem(itemId, actor.organization_id);
  return presentItem(after as repo.InvoiceItemRow);
};

/** `DELETE /invoice-items/:id`. */
export const deleteItem = async (itemId: string, actor: Actor) => {
  const item = await requireItem(itemId, actor.organization_id);
  // Audit FIN-06 (D4): deleting a line is a discount of what the line was worth.
  await assertMayCut(item, null, actor);
  await onDraft(item.invoice_id, actor, (tx) => repo.deleteItems(tx, [itemId]));
  return { id: itemId };
};

/**
 * A draft's visit lines rebuilt from `lines`: the visit's own lines (procedures, the system's consultation line) are replaced; lines
 * added by hand stay. Inside the caller's transaction, after the patient's billing lock.
 */
const replaceVisitLines = async (tx: repo.Tx, id: string, items: repo.InvoiceItemRow[], lines: NewLine[], snapshot: Snapshot) => {
  const own = items.filter(isVisitOwnLine);
  if (own.length > 0) await repo.deleteItems(tx, own.map((i) => i.id));
  if (lines.length > 0) await repo.createItems(tx, lines.map((l, i) => itemData(id, l, headerOf(snapshot), i)));
};

/** The audit changes of a rebuilt draft (§17): the header that changed and, for a visit's invoice, the lines before and after. */
const rebuildChanges = (before: { row: Record<string, unknown>; items: repo.InvoiceItemRow[] }, detail: InvoiceDetail, withItems: boolean): AuditChanges => {
  const pickHeader = (source: Record<string, unknown>) => Object.fromEntries(REFRESHED_FIELDS.map((k) => [k, source[k]]));
  const after = { ...pickHeader(detail), insurance_company_id: detail.insurance_company?.id ?? null };
  const changes: Record<string, { before: unknown; after: unknown }> = { ...(auditService.diff(pickHeader(before.row), after) ?? {}) };
  if (withItems) changes.items = { before: before.items.map(lineRef), after: detail.items.map(lineRef) };
  return Object.keys(changes).length ? changes : null;
};

/**
 * `POST /invoices/:id/refresh` (draft): coverage, tax and — for a visit's invoice — the consultation fee and the
 * completed procedures are read again; lines added by hand stay. Nothing changes without it (§21 Billing 13). 052 (MVP v1.50 §12
 * rule 16): the coverage is read for the route the draft is billed by (`bill_as` — a cash bill stays cash).
 */
export const refreshInvoice = async (id: string, actor: Actor, meta: RequestMeta) => {
  const current = await repo.findDetail(id, actor.organization_id);
  if (!current) throw notFound('billing.invoice_not_found');
  if (current.status !== 'draft') throw conflict('billing.invoice_not_draft');
  if (current.encounter?.status === 'cancelled') throw conflict('invoice.encounter_cancelled');
  const [settings, patient] = await Promise.all([settingsOrThrow(actor.organization_id), repo.findPatient(current.patient_id, actor.organization_id)]);
  if (!patient) throw notFound('errors.patient_not_found');
  const enc = current.encounter_id ? await repo.findEncounter(current.encounter_id, actor.organization_id) : null;
  const day = enc ? isoDate(enc.encounter_date) : isoDate(current.invoice_date);
  const snapshot = await snapshotOn(patient, actor.organization_id, day, settings, current.bill_as);

  const before = await onDraft(id, actor, async (tx) => {
    const row = await repo.findPlain(tx, id);
    const items = await repo.findItems(tx, id);
    await repo.updateInvoice(tx, id, snapshotColumns(snapshot));
    if (enc) {
      // Under the patient's billing lock, as a new draft is: what counts as billed cannot change before the lines are written.
      await repo.lockPatientBilling(tx, current.patient_id);
      const { lines } = await encounterLines(enc, settings, id, tx);
      // #722: the rebuilt lines are held to the group rule - against each other, and against the hand-added lines a refresh keeps.
      const clash = await visitGroupClash(tx, { id, encounter_id: current.encounter_id }, lines, actor.organization_id, items.filter(isVisitOwnLine).map((i) => i.id));
      if (clash) throw visitGroupRefusal(clash);
      await replaceVisitLines(tx, id, items, lines, snapshot);
    }
    // 061: every draft kind — a manual, plan or check-in draft as well — takes its service lines' tax flag from the service again.
    const fresh = await repo.findItems(tx, id);
    const ids = fresh.map((i) => i.service_id).filter((sid): sid is string => !!sid);
    const exempt = new Map((ids.length ? await repo.findServicesTx(tx, ids, actor.organization_id) : []).map((s) => [s.id, s.vat_exempt]));
    for (const item of fresh) {
      if (item.service_id && exempt.has(item.service_id) && exempt.get(item.service_id) !== item.vat_exempt) await repo.updateItem(tx, item.id, { vat_exempt: exempt.get(item.service_id) as boolean });
    }
    return { row, items };
  });
  const detail = await detailOf(id, actor.organization_id, 'all');
  // Self-audited (§17): the header that changed and, for a visit's invoice, the lines before and after the rebuild.
  void recordInvoice('update', { id, branch_id: before.row.branch_id }, rebuildChanges(before, detail, !!enc), actor, meta);
  return detail;
};

/** What a refresh may change on the invoice row (the coverage and tax snapshot, and the totals that follow); 052: the route. */
const REFRESHED_FIELDS = [
  'bill_as', 'file_type', 'insurance_company_id', 'discount_pct', 'copay_pct', 'medication_copay_pct', 'coverage_expired', 'vat_rate', 'vat_exempt_reason',
  'subtotal', 'tax_amount', 'total', 'patient_total', 'insurer_total', 'patient_balance', 'insurer_balance',
] as const;

/** A line as the audit trail keeps it. */
const lineRef = (i: { id: string; line_kind: string; description: string; procedure_id: string | null; quantity: number; total: { toString(): string } }) => ({
  id: i.id,
  line_kind: i.line_kind,
  description: i.description,
  procedure_id: i.procedure_id,
  quantity: i.quantity,
  total: money(i.total.toString()),
});

/**
 * The `onEncounterCancelled` handler (review fix 4): a reopened visit that is then cancelled leaves no live draft behind — its
 * draft is cancelled with the reason `visit cancelled` and the change recorded for the person who cancelled the visit. An issued
 * invoice is left alone (it needs a credit note).
 */
export const cancelDraftOfCancelledVisit = async (encounterId: string, actor: Actor) => {
  // 052 (MVP v1.50 §12 rule 19): the visit's one draft; an issued invoice refused the cancel before it happened (`assertVisitCancellable`).
  const existing = await repo.findDraftByEncounter(encounterId);
  if (!existing) return;
  const cancelled = await repo.transaction(async (tx) => {
    const locked = await repo.lock(tx, existing.id, actor.organization_id);
    // 047 (MVP v1.45 §6 rule 35): money of a branch the member does not work in is not theirs to change.
    if (locked && !worksIn(locked.branch_id)) throw notFound('billing.invoice_not_found');
    if (!locked || locked.status !== 'draft') return false;
    await repo.updateInvoice(tx, existing.id, { status: 'cancelled', cancelled_at: new Date(), cancelled_by: actor.id, cancellation_reason: VISIT_CANCELLED_REASON });
    return true;
  });
  if (!cancelled) return;
  void recordInvoice(
    'update',
    existing,
    { status: { before: 'draft', after: 'cancelled' }, cancellation_reason: { before: null, after: VISIT_CANCELLED_REASON } },
    actor,
    NO_META
  );
};

/**
 * 052 (MVP v1.50 §12 rule 19): the `beforeEncounterCancel` handler, inside the visit cancel's transaction — a visit whose live
 * invoice is issued (or partially paid, paid, overdue) and not fully credited is not cancelled: 409 naming that invoice, until it is
 * cancelled (no money moved) or refunded and credited in full. A draft is still cancelled with the visit (`cancelDraftOfCancelledVisit`).
 * The visit's invoices are locked, so an *Issue* at the same moment either waits and then refuses the cancelled visit, or wins.
 */
export const assertVisitCancellable = async (tx: repo.Tx, encounterId: string, organization_id: string) => {
  const billed = (await repo.lockVisitInvoices(tx, encounterId, organization_id)).find((i) => i.status !== 'draft' && !i.fully_credited);
  if (billed) {
    throw new AppError(409, 'encounter.has_issued_invoice', { invoice_id: billed.id, invoice_number: billed.invoice_number }, { number: billed.invoice_number ?? '' });
  }
};

// ---- sending the bill while the visit is open (052, MVP v1.50 §12 rules 38–39) ----------------------------------------

/** Invoices Send scope (§20 (a)): `own` = the doctor's own visits. */
export type SendScope = 'all' | 'own';

/** What *Send bill* did, with the invoice in the caller's Invoices Read scope. */
export interface SentBill {
  invoice: InvoiceDetail;
  /** A new draft — the visit's first invoice, or a supplementary one (rule 39). */
  created: boolean;
  supplementary: boolean;
  /** Only issued invoices and nothing new to bill: the newest is answered as it is. */
  unchanged: boolean;
  /** The sent draft no longer billed anything and held only the visit's own lines: it was cancelled (rule 27, `invoice.nothing_to_bill`). */
  cancelled: boolean;
  /** `billing.route_frozen`: an issued invoice keeps its route — the one asked for was not applied. */
  warnings: string[];
}

/** 052 (rule 38): the 409 of a send with nothing to bill — the would-be reason, never stored (rule 27 reasons are set at closing). */
const nothingToSend = (reason: NothingToSendReason) => new AppError(409, `invoice.nothing_to_bill_reason.${reason}`, { code: 'nothing_to_bill', reason });

/** Why an open visit has nothing to send: its services are all on plan invoices, the consultation was paid at check-in (rule 29), or its fee is 0. */
const nothingToSendReason = (enc: repo.BillingEncounter, built: VisitLines): NothingToSendReason => {
  if (built.completed > 0 && built.billedElsewhere === built.completed) return 'covered_by_plan';
  if (built.checkIn) return 'paid_at_check_in';
  if (enc.visit_category === 'treatment_session') return 'treatment_session';
  return enc.visit_category === 'follow_up' ? 'free_follow_up' : 'no_fee';
};

/** The caller's Invoices Read scope — what an answer shows of an invoice (a doctor's `summary`: totals, no payment rows). */
const invoiceReadScope = async (actor: Actor): Promise<Scope> => {
  const grant = ((await permissionService.effectivePermissions(actor.id)) ?? []).find((p) => p.resource === 'invoices' && p.action === 'read');
  return grant?.scope === 'all' ? 'all' : 'summary';
};

type SendOutcome =
  | { kind: 'created'; invoice: repo.InvoiceRow; supplementary: boolean }
  | { kind: 'rebuilt'; id: string; branch_id: string; before: { row: repo.InvoiceRow; items: repo.InvoiceItemRow[] } }
  | { kind: 'cancelled'; id: string; branch_id: string }
  | { kind: 'unchanged'; id: string; branch_id: string; bill_as: string }
  | { kind: 'raced'; id: string; branch_id: string };

/**
 * `POST /encounters/:encounterId/bill` (052, MVP v1.50 §12 rule 38 — *Send insurance bill* / *Send cash bill*): the doctor hands an
 * open visit's bill to the desk; the visit and its appointment stay as they are. Under the patient's billing lock, with the visit's
 * invoices locked: its draft is rebuilt with the route (hand-added lines and the invoice discount kept; emptied of everything billable
 * and holding only visit lines, it is cancelled); without one, a new draft when something is billable — a supplementary one (rule 39)
 * while its other invoices are issued; only issued invoices and nothing new: the newest, unchanged; nothing at all: 409 with the
 * would-be reason (nothing stored). A closed visit is the desk's (*Create invoice*), a cancelled one is refused. Self-audited.
 */
export const sendVisitBill = async (encounterId: string, billAs: BillAs, actor: Actor, scope: SendScope, meta: RequestMeta): Promise<SentBill> => {
  const enc = await repo.findEncounter(encounterId, actor.organization_id);
  // (a) own: another doctor's visit is not theirs (404, never 403); 047 (§6 rule 35): nor is a visit of another branch.
  if (!enc || (scope === 'own' && enc.provider_id !== actor.id) || !worksIn(enc.branch_id)) throw notFound('errors.encounter_not_found');
  if (enc.status === 'cancelled') throw conflict('invoice.encounter_cancelled');
  if (enc.status !== 'in_progress') throw conflict('invoice.visit_closed');
  const [patient, settings] = await Promise.all([requireActivePatient(enc.patient_id, actor.organization_id), settingsOrThrow(actor.organization_id)]);
  const day = isoDate(enc.encounter_date);
  const snapshot = await snapshotOn(patient, actor.organization_id, day, settings, billAs);
  const base: Base = { organization_id: actor.organization_id, branch_id: enc.branch_id, patient_id: enc.patient_id, encounter_id: enc.id, treatment_plan_id: null, invoice_date: day, created_by: actor.id };

  let outcome: SendOutcome;
  try {
    outcome = await repo.transaction(async (tx): Promise<SendOutcome> => {
      // Sending/rebuilding a live visit bill is still an episode write. Serialize it with takeover before
      // locking the encounter or invoice rows, then recheck the current provider/receptionist in-transaction.
      await lockEpisodeTeamForParent(tx, { type: 'encounter', id: enc.id }, actor);
      // The lock order of a draft's refresh and re-completion — the invoice rows, then the patient's billing lock — so a *Close
      // visit* or a *Refresh* at the same moment waits instead of deadlocking. The visit's live invoices are locked against an
      // issue or a cancel; what counts as billed is read under the billing lock.
      // Audit A1: the visit row first, like a *Cancel visit* (its update, then the invoices): a cancel and a send serialise on it, so a
      // cancelled visit never gains a draft. A completion commits its status before its draft transaction starts, so a send that gets
      // this lock after it reads the visit closed and leaves before any invoice lock is taken.
      const status = await repo.lockEncounterStatus(tx, enc.id);
      if (status === 'cancelled') throw conflict('invoice.encounter_cancelled');
      if (status !== 'in_progress') throw conflict('invoice.visit_closed');
      const invoices = await repo.lockVisitInvoices(tx, enc.id, actor.organization_id);
      await repo.lockPatientBilling(tx, enc.patient_id);
      // A draft made between the two locks (a completion, a *Create invoice*): answer with it as it is.
      const fresh = (await repo.findVisitInvoices(enc.id, tx)).find((i) => !invoices.some((l) => l.id === i.id));
      if (fresh) return { kind: 'raced', id: fresh.id, branch_id: fresh.branch_id };
      const draft = invoices.find((i) => i.status === 'draft');
      if (draft) {
        const items = await repo.findItems(tx, draft.id);
        const built = await encounterLines(enc, settings, draft.id, tx);
        if (!hasInvoiceLines(built) && items.every(isVisitOwnLine)) {
          await repo.updateInvoice(tx, draft.id, { status: 'cancelled', cancelled_at: new Date(), cancelled_by: actor.id, cancellation_reason: NOTHING_TO_BILL_REASON });
          return { kind: 'cancelled', id: draft.id, branch_id: draft.branch_id };
        }
        const row = await repo.findPlain(tx, draft.id);
        await repo.updateInvoice(tx, draft.id, snapshotColumns(snapshot));
        await replaceVisitLines(tx, draft.id, items, built.lines, snapshot);
        await reprice(tx, draft.id);
        return { kind: 'rebuilt', id: draft.id, branch_id: draft.branch_id, before: { row, items } };
      }
      const built = await encounterLines(enc, settings, undefined, tx);
      if (hasInvoiceLines(built)) return { kind: 'created', invoice: await writeDraft(tx, base, snapshot, built.lines), supplementary: built.supplementary };
      const newest = invoices[0];
      if (newest) return { kind: 'unchanged', id: newest.id, branch_id: newest.branch_id, bill_as: newest.bill_as };
      // 049 (MVP v1.47 §5 SR4): a consultation whose fee was never chosen is undecided — the link to it, not "nothing to bill".
      if (built.feeUnset) throw setupRequired('consultation_fees', setupProviderOf(enc.provider_id, enc.provider));
      throw nothingToSend(nothingToSendReason(enc, built));
    });
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    // A completion or a *Create invoice* raced the send: the draft index let one through; the send answers with it.
    const draft = await repo.findDraftByEncounter(enc.id);
    if (!draft) throw error;
    outcome = { kind: 'raced', id: draft.id, branch_id: draft.branch_id };
  }

  const id = outcome.kind === 'created' ? outcome.invoice.id : outcome.id;
  if (outcome.kind === 'created') {
    await recordCreate(outcome.invoice, actor, meta, {
      bill_as: { before: null, after: billAs },
      ...(outcome.supplementary ? { supplementary: { before: null, after: true } } : {}),
    });
  }
  await markOverdue(actor.organization_id);
  const row = await repo.findDetail(id, actor.organization_id);
  if (!row) throw notFound('billing.invoice_not_found');
  const full = presentDetail(row, 'all');
  if (outcome.kind === 'created' || outcome.kind === 'rebuilt') await announceBill('bill_sent', id, actor.organization_id, enc);
  if (outcome.kind === 'rebuilt') void recordInvoice('update', { id, branch_id: outcome.branch_id }, rebuildChanges(outcome.before, full, true), actor, meta);
  if (outcome.kind === 'cancelled') {
    void recordInvoice(
      'update',
      { id, branch_id: outcome.branch_id },
      { status: { before: 'draft', after: 'cancelled' }, cancellation_reason: { before: null, after: NOTHING_TO_BILL_REASON } },
      actor,
      meta
    );
  }
  if (outcome.kind === 'unchanged' || outcome.kind === 'raced') void recordInvoice('read', { id, branch_id: outcome.branch_id }, null, actor, meta);
  const readScope = await invoiceReadScope(actor);
  return {
    invoice: readScope === 'all' ? full : presentDetail(row, 'summary'),
    created: outcome.kind === 'created',
    supplementary: outcome.kind === 'created' && outcome.supplementary,
    unchanged: outcome.kind === 'unchanged',
    cancelled: outcome.kind === 'cancelled',
    warnings: outcome.kind === 'unchanged' && outcome.bill_as !== billAs ? ['billing.route_frozen'] : [],
  };
};

// ---- the visit's services and their collection (052, MVP v1.50 §12 rule 35) --------------------------------------------

/** Who recorded an invoice's patient payments — one entry per person, the amount net of what was refunded of their payments. */
export interface Collector {
  id: string;
  name: string;
  name_ar: string | null;
  employee_number: string | null;
  amount: string;
  /** The method of their latest payment on the invoice. */
  method: string;
  last_paid_at: Date;
  /** How many payments they recorded on it. */
  count: number;
}

type InvoiceSource = 'visit' | 'check_in' | 'plan' | 'other';

interface BillingInvoiceRef {
  id: string;
  invoice_number: string | null;
  status: string;
  bill_as: string;
  patient_balance: { toString(): string };
  insurer_balance: { toString(): string };
  created_at: Date;
  source: InvoiceSource;
}

/** Each invoice's collectors, in the order they first took money on it. */
const collectorsOf = (payments: Awaited<ReturnType<typeof repo.findInvoicePayments>>) => {
  const out = new Map<string, Map<string, Collector & { units: number }>>();
  for (const p of payments) {
    const byReceiver = out.get(p.invoice_id) ?? new Map<string, Collector & { units: number }>();
    const net = toUnits(p.amount.toString()) - p.refunds.reduce((sum, r) => sum + toUnits(r.amount.toString()), 0);
    const entry = byReceiver.get(p.receiver.id) ?? { ...personRef(p.receiver), employee_number: p.receiver.employee_number, amount: zero(), method: p.payment_method, last_paid_at: p.created_at, count: 0, units: 0 };
    entry.units += net;
    entry.count += 1;
    entry.method = p.payment_method;
    entry.last_paid_at = p.created_at;
    byReceiver.set(p.receiver.id, entry);
    out.set(p.invoice_id, byReceiver);
  }
  return new Map([...out].map(([invoiceId, byReceiver]) => [invoiceId, [...byReceiver.values()].map(({ units, ...c }) => ({ ...c, amount: fromUnits(units) }))]));
};

/**
 * `GET /encounters/:encounterId/billing` (052, MVP v1.50 §12 rules 35, 38 — *Collected by*): the visit's services and the invoices
 * that bill them, read like the consultation row (Invoices Read; a doctor's summary scope reaches their own visits only, another's is
 * 404). Each completed service maps to the live invoice that bills it — a line of its own, or a plan invoice of its planned item —
 * or to none. Two questions, two answers (#54, owner decision 2026-12-16, `specs/052-bill-handoff/spec.md` US4 and FR-014):
 * *who may see the collectors at all* - Payments Read, or the visit's assigned provider, whose rows those are; and *what they
 * see* - the amount, the method and the last payment time need Payments Read, and the provider gets the identity alone. Also
 * whether *Send insurance bill* applies (an insurance coverage in force on the visit day) and whether the sent bill misses
 * services (*Send again*).
 */
export const visitBilling = async (encounterId: string, actor: Actor, scope: Scope) => {
  const consultation = await visitConsultation(encounterId, actor, scope);
  const enc = await repo.findEncounter(encounterId, actor.organization_id);
  if (!enc) throw notFound('errors.encounter_not_found');
  const chains = await repo.findPlannedChains(enc.procedures.map((p) => p.planned_procedure_id).filter((id): id is string => !!id));
  const [grants, visitInvoices, owners, checkIn, coverage] = await Promise.all([
    permissionService.effectivePermissions(actor.id),
    repo.findVisitInvoices(enc.id),
    repo.findLineOwners(enc.procedures.map((p) => p.id), [...new Set([...chains.values()].flat())]),
    enc.appointment_id ? repo.findLiveByAppointment(enc.appointment_id) : Promise.resolve(null),
    coverageService.coverageOn(enc.patient_id, actor.organization_id, isoDate(enc.encounter_date)),
  ]);

  const refs = new Map<string, BillingInvoiceRef>();
  if (checkIn) refs.set(checkIn.id, { ...checkIn, source: 'check_in' });
  for (const i of [...visitInvoices].reverse()) refs.set(i.id, { ...i, source: 'visit' });
  // Owner walk 2026-10-31 (D4): planned work of a fixed-price plan is covered by its agreement - never on the visit's bill, never unbilled.
  const fixedItems = await repo.findFixedPlanItemIds(enc.procedures.map((p) => p.planned_procedure_id).filter((id): id is string => !!id));
  const rows: Record<string, { invoice_id: string | null; via_plan: boolean; covered_by_agreement: boolean }> = {};
  let unbilled = 0;
  for (const p of enc.procedures) {
    const chain = p.planned_procedure_id ? (chains.get(p.planned_procedure_id) ?? [p.planned_procedure_id]) : [];
    const direct = owners.find((o) => o.procedure_id === p.id);
    const viaPlan = direct ? undefined : owners.find((o) => !!o.planned_procedure_id && chain.includes(o.planned_procedure_id));
    const owner = direct ?? viaPlan;
    const covered = !direct && !!p.planned_procedure_id && fixedItems.has(p.planned_procedure_id);
    rows[p.id] = { invoice_id: owner?.invoice.id ?? null, via_plan: !direct && !!viaPlan, covered_by_agreement: covered };
    if (owner && !refs.has(owner.invoice.id)) {
      const source: InvoiceSource = owner.invoice.encounter_id === enc.id ? 'visit' : owner.invoice.treatment_plan_id ? 'plan' : owner.invoice.appointment_id ? 'check_in' : 'other';
      refs.set(owner.invoice.id, { ...owner.invoice, source });
    }
    if (!owner && !covered && toUnits(p.unit_price.toString()) * p.quantity > 0) unbilled += 1;
  }

  // #54: the two halves of the rule, named, because the owner's decision turns on the difference between them and the ternary
  // this used to be read as one thing. `seesCollectedAmounts` is the permission - Payments Read, and nothing else - and it alone
  // unlocks the amount, the method and the last payment time. `seesCollectors` is who may see the collectors at all: the same
  // permission, or the visit's own provider, whose rows they are. The provider's view is stripped to the identity where the
  // payload is built below; that stripping is the decision, not an accident of which fields the query happened to return.
  // Owner decision 2026-12-16: "لو معاه ال permission ماشى غير كدا لا" - with the permission the amount is fine, otherwise not.
  const seesCollectedAmounts = (grants ?? []).some((g) => g.resource === 'payments' && g.action === 'read');
  const seesCollectors = (r: BillingInvoiceRef) =>
    seesCollectedAmounts || (enc.provider_id === actor.id && (r.source === 'visit' || r.source === 'check_in'));
  const collectorInvoiceIds = [...refs.values()].filter(seesCollectors).map((r) => r.id);
  const collectorInvoices = new Set(collectorInvoiceIds);
  const collectors = collectorsOf(await repo.findInvoicePayments(collectorInvoiceIds));
  // The visit's first live invoice (oldest) carries the consultation; every later one is supplementary (rule 39).
  const firstVisitInvoice = visitInvoices.at(-1)?.id ?? null;
  return {
    encounter_status: enc.status,
    // Rule 38: *Send insurance bill* only with an insurance coverage in force on the visit day (an expired card bills as cash, rule 16).
    can_bill_insurance: coverage?.file_type === 'insurance' && coverage.status !== 'expired',
    unbilled_count: unbilled,
    // *Send again*: the visit is open, its bill was sent, and services were added that are on no invoice.
    bill_out_of_date: enc.status === 'in_progress' && visitInvoices.length > 0 && unbilled > 0,
    invoices: [...refs.values()].map((r) => ({
      id: r.id,
      invoice_number: r.invoice_number,
      status: r.status,
      bill_as: r.bill_as,
      source: r.source,
      supplementary: r.source === 'visit' && r.id !== firstVisitInvoice,
      patient_balance: moneyOf(r.patient_balance),
      insurer_balance: moneyOf(r.insurer_balance),
      collected_by: collectorInvoices.has(r.id)
        ? (collectors.get(r.id) ?? []).map((c) => seesCollectedAmounts ? c : {
            id: c.id, name: c.name, name_ar: c.name_ar, employee_number: c.employee_number,
          })
        : null,
    })),
    consultation,
    rows,
  };
};

// ---- issue and cancel ----------------------------------------------------------------------------------------------

/**
 * 049 (MVP v1.47 §12 rules 14 and 17): a visit's invoice is not issued while its consultation is undecided — the category's fee was
 * never chosen, no check-in invoice bills it and the invoice holds no consultation line. Once the fee is chosen, *Refresh* adds the
 * line. Inside the issue's transaction.
 */
const assertConsultationDecided = async (tx: repo.Tx, invoiceId: string, encounterId: string, organization_id: string, settings: BillingSettings) => {
  const enc = await repo.findEncounter(encounterId, organization_id, tx);
  if (!enc || (await feeFor(enc.provider, enc.visit_category, settings, enc.appointment_id)) !== null) return;
  if (enc.appointment_id && (await repo.findLiveByAppointment(enc.appointment_id, tx))) return;
  if ((await repo.findItems(tx, invoiceId)).some((i) => i.line_kind === 'consultation')) return;
  // 052 (MVP v1.50 §12 rules 14, 39): a supplementary invoice never carries the consultation — the visit's first invoice decided it.
  if (await repo.hasOtherVisitInvoice(encounterId, [invoiceId], tx)) return;
  throw setupRequired('consultation_fees', setupProviderOf(enc.provider_id, enc.provider));
};

/**
 * 061 (MVP v1.61 §12 rules 15–17; owner decision 2026-10-31): the tax terms a refresh would read now against what the draft holds —
 * the clinic's VAT rate, the citizen exemption and each service line's `vat_exempt`. `null` when nothing differs; otherwise the
 * differing terms only, as `{ before, after }`, for the refusal `invoice.vat_changed`. Inside the caller's transaction, under the lock.
 */
const vatDrift = async (tx: repo.Tx, invoice: Awaited<ReturnType<typeof repo.findPlain>>, organization_id: string) => {
  const [settings, patient, items] = await Promise.all([settingsOrThrow(organization_id, tx), repo.findPatient(invoice.patient_id, organization_id, tx), repo.findItems(tx, invoice.id)]);
  if (!patient) return null;
  // On the transaction's own connection (AUD-14): under a burst of issues a read on a second connection leaves every pooled connection held by a transaction waiting for one more.
  const country = await repo.branchCountry(patient.branch_id, tx);
  const serviceIds = items.map((i) => i.service_id).filter((id): id is string => !!id);
  const services = new Map((serviceIds.length ? await repo.findServicesTx(tx, serviceIds, organization_id) : []).map((s) => [s.id, s.vat_exempt]));
  const before: Record<string, unknown> = {};
  const after: Record<string, unknown> = {};
  const rate = Number(settings.vat_rate.toString());
  if (Number(invoice.vat_rate.toString()) !== rate) {
    before.vat_rate = Number(invoice.vat_rate.toString()).toFixed(2);
    after.vat_rate = rate.toFixed(2);
  }
  const reason = isCitizenExempt(settings, patient, country) ? 'citizen' : 'none';
  if (invoice.vat_exempt_reason !== reason) {
    before.vat_exempt_reason = invoice.vat_exempt_reason;
    after.vat_exempt_reason = reason;
  }
  const lines = items.filter((i) => i.service_id && services.has(i.service_id) && services.get(i.service_id) !== i.vat_exempt);
  if (lines.length > 0) {
    before.lines = lines.map((i) => ({ id: i.id, vat_exempt: i.vat_exempt }));
    after.lines = lines.map((i) => ({ id: i.id, vat_exempt: services.get(i.service_id as string) }));
  }
  return Object.keys(before).length ? { before, after } : null;
};

/**
 * `POST /invoices/:id/issue`: freezes the draft under the next number of the year; a zero total is paid at once. 039 (rule 33): a
 * check-in invoice issued with nothing for the patient to pay (copay 0 %, a 100 % discount) admits its Awaiting-payment patient.
 * 049 (MVP v1.47 §12 rule 17, §5 SR5 d): refused with `setup_required` until the billing settings were saved once (the first issue
 * locks the currency for good — rule 34), and for a visit's invoice whose consultation is undecided.
 */
export const issueInvoice = async (id: string, actor: Actor, meta: RequestMeta = NO_META) => {
  const settings = await settingsOrThrow(actor.organization_id);
  const issued = await repo.transaction(async (tx) => {
    await lockInvoiceTeam(tx, id, actor);
    const locked = await repo.lock(tx, id, actor.organization_id);
    // 047 (MVP v1.45 §6 rule 35): money of a branch the member does not work in is not theirs to change.
    if (locked && !worksIn(locked.branch_id)) throw notFound('billing.invoice_not_found');
    if (!locked) throw notFound('billing.invoice_not_found');
    // F1 (audit C5-20): the first issued invoice locks the currency - a currency change in flight finishes first (shared/currency-lock.ts).
    await holdCurrency(tx, actor.organization_id);
    if (!canTransition('issue', locked.status)) throw conflict('invoice.invalid_transition');
    if (!settings.billing_confirmed_at) throw setupRequired('billing');
    const invoice = await repo.findPlain(tx, id);
    if (invoice.encounter_id && (await repo.encounterStatus(tx, invoice.encounter_id)) === 'cancelled') throw conflict('invoice.encounter_cancelled');
    if (invoice.encounter_id) await assertConsultationDecided(tx, id, invoice.encounter_id, actor.organization_id, settings);
    // 061 (MVP v1.61 §12 rule 17): the tax terms are read again at issue; a draft whose terms changed is refreshed by hand, never silently.
    const drift = await vatDrift(tx, invoice, actor.organization_id);
    if (drift) throw new AppError(409, 'invoice.vat_changed', { code: 'vat_changed', ...drift });
    const issuedItems = await repo.findItems(tx, id);
    // Audit C5-21: an empty draft would take an INV number and become `paid` for nothing; a draft of lines worth 0 still issues (rule 17).
    if (issuedItems.length === 0) throw conflict('invoice.no_lines');
    // 063 (MVP v1.63 §12 rule 43): in an e-invoicing clinic everything that would stop the signed document (certificate, unsupported lines, buyer ID, amounts) is found
    // here, before this issue writes anything; a clinic that does not use the feature takes no step of it.
    await runBeforeIssue({ tx, organization_id: actor.organization_id, actor_id: actor.id, branch_id: locked.branch_id, kind: 'invoice', record_id: id, issued_at: new Date() });
    const exemptLines = issuedItems.filter((i) => i.vat_exempt).map((i) => i.id);
    // One instant, one local day: the counter's year and the printed year can never differ around midnight of 31 December.
    const now = new Date();
    const today = dateInZone(now, settings.timezone);
    const year = today.slice(0, 4);
    const sequence = await nextSequenceTx(tx, actor.organization_id, `invoice:${year}`);
    const number = `${INVOICE_PREFIX}-${year}-${padSequence(sequence)}`;
    const status = Number(invoice.total) === 0 ? 'paid' : 'issued';
    await repo.updateInvoice(tx, id, {
      status,
      invoice_number: number,
      issued_at: now,
      issued_by: actor.id,
      due_date: invoice.due_date ?? parseDate(addDays(today, settings.payment_terms_days)),
    });
    // #129: what the ledger did with this invoice, carried back to the desk - an invoice that posts nothing must not look like one that did.
    const ledger = await captureIssuedInvoice(tx, { ...invoice, invoice_date: parseDate(today) }, issuedItems, locked.branch_id);
    // 063: LAST in the transaction - the e-invoice document(s) and the unit's chain row (a row lock lasts until COMMIT; data-model.md, locking order).
    const einvoice = await runOnIssued({ tx, organization_id: actor.organization_id, actor_id: actor.id, branch_id: locked.branch_id, kind: 'invoice', record_id: id, issued_at: now });
    if (einvoice.mode !== 'none') await repo.setInvoiceEInvoice(tx, id, einvoice);
    return { branch_id: locked.branch_id, status, number, terms: { vat_rate: Number(invoice.vat_rate.toString()).toFixed(2), vat_exempt_reason: invoice.vat_exempt_reason, exempt_lines: exemptLines }, ledger };
  });
  // 061 (FR-006): the issue records the tax terms it was checked against (the generic middleware records changed columns only).
  void recordInvoice('update', { id, branch_id: issued.branch_id }, { status: { before: 'draft', after: issued.status }, invoice_number: { before: null, after: issued.number }, vat_terms: { before: null, after: issued.terms } }, actor, meta);
  const branch_id = issued.branch_id;
  // 025 (research R7, FR-032): the branch's dashboard shows the issued invoice at its next read.
  await invalidateDashboard(actor.organization_id, branch_id);
  await admitIfPaid(id, actor, meta);
  // #129: `ledger` rides along with the invoice the desk gets back, so the screen can say whether the accounts recorded it.
  return { ...(await detailOf(id, actor.organization_id, 'all')), ledger: issued.ledger };
};

/**
 * `POST /invoices/:id/cancel` (rule 19): before any money moved — no patient payment, no insurer allocation, no credit note; the
 * invoice stays on file as cancelled.
 */
export const cancelInvoice = async (id: string, reason: string, actor: Actor) => {
  const branch_id = await repo.transaction(async (tx) => {
    await lockInvoiceTeam(tx, id, actor);
    const locked = await repo.lock(tx, id, actor.organization_id);
    // 047 (MVP v1.45 §6 rule 35): money of a branch the member does not work in is not theirs to change.
    if (locked && !worksIn(locked.branch_id)) throw notFound('billing.invoice_not_found');
    if (!locked) throw notFound('billing.invoice_not_found');
    if (locked.status === 'cancelled') throw conflict('invoice.invalid_transition');
    // Audit FIN-14 (D2): cancel is for drafts only; an issued invoice is corrected by a credit note (older cancelled invoices stay as they are).
    if (locked.status !== 'draft') throw conflict('invoice.issued_not_cancellable');
    if (await repo.hasMoneyMoved(tx, id)) throw conflict('invoice.has_payments');
    if (!canTransition('cancel', locked.status)) throw conflict('invoice.invalid_transition');
    await repo.updateInvoice(tx, id, { status: 'cancelled', cancelled_at: new Date(), cancelled_by: actor.id, cancellation_reason: reason });
    return locked.branch_id;
  });
  await invalidateDashboard(actor.organization_id, branch_id);
  return detailOf(id, actor.organization_id, 'all');
};

// ---- money movements -----------------------------------------------------------------------------------------------

/**
 * Brings an issued invoice's paid amounts, balances and status in line with what moved (R7, rule 18) — inside the
 * caller's transaction, after it has locked the invoice and written its payment / refund / allocation row.
 */
export const settle = async (tx: repo.Tx, id: string) => {
  const invoice = await repo.findPlain(tx, id);
  // Audit 2026-10-19 (AUD-14): read inside the caller's transaction — on the app client it held a second connection.
  const org = await settingsOrThrow(invoice.organization_id, tx);
  const [moved, [sent, receivedCredit], advanceApplied, adjudications] = await Promise.all([
    repo.sumMoney(tx, id),
    findAppliedCredit(tx, invoice.organization_id, id),
    tx.patientAdvanceApplication.aggregate({ where: { organization_id: invoice.organization_id, invoice_id: id }, _sum: { amount: true } }),
    tx.insurerAdjudication.groupBy({ by: ['decision'], where: { organization_id: invoice.organization_id, invoice_id: id }, _sum: { amount: true } }),
  ]);
  const transferred = toUnits(adjudications.find((row) => row.decision === 'transfer_to_patient')?._sum.amount?.toString() ?? '0');
  const loss = toUnits(adjudications.find((row) => row.decision === 'credit_loss')?._sum.amount?.toString() ?? '0');
  const applied = toUnits(receivedCredit._sum.amount?.toString() ?? '0') - toUnits(sent._sum.amount?.toString() ?? '0')
    + toUnits(advanceApplied._sum.amount?.toString() ?? '0');
  const received = toUnits(moved.received);
  const refunded = toUnits(moved.refunded);
  const insurerPaid = toUnits(moved.insurer_paid);
  const patientTotal = toUnits(invoice.patient_total.toString());
  const insurerTotal = toUnits(invoice.insurer_total.toString());
  const patientPaid = received - refunded;
  const patientBalance = patientTotal + transferred - patientPaid - toUnits(invoice.credit_patient.toString()) - applied;
  const insurerBalance = insurerTotal - transferred - loss - insurerPaid - toUnits(invoice.credit_insurer.toString());
  const status = statusOf({
    patient_total: patientTotal + transferred,
    insurer_total: insurerTotal - transferred - loss,
    patient_received: received,
    patient_refunded: refunded,
    patient_credit_applied: applied,
    insurer_paid: insurerPaid,
    credit_patient: toUnits(invoice.credit_patient.toString()),
    credit_insurer: toUnits(invoice.credit_insurer.toString()),
    due_date: invoice.due_date ? isoDate(invoice.due_date) : null,
    today: nowInZone(org.timezone).date,
  });
  await repo.updateInvoice(tx, id, {
    patient_paid: fromUnits(patientPaid),
    paid_amount: fromUnits(patientPaid),
    insurer_paid: fromUnits(insurerPaid),
    patient_balance: fromUnits(patientBalance),
    balance: fromUnits(patientBalance),
    insurer_balance: fromUnits(insurerBalance),
    status,
  });
  return { status, patient_balance: fromUnits(patientBalance) };
};

/** The organisation's local calendar day (invoices, payments and the overdue rule all use it). */
export const organizationToday = async (organization_id: string) => nowInZone((await settingsOrThrow(organization_id)).timezone).date;

// ---- what a patient owes (US5) --------------------------------------------------------------------------------------

/**
 * `GET /patients/:id/balance` (rule 24): billed, paid, credits, outstanding (the positive patient balances), `credit_due` (what the
 * clinic owes the patient back — the negative balances, rule 20, as a positive amount) and the insurers' pending share.
 */
export const patientBalance = async (patient_id: string, organization_id: string) => {
  const patient = await repo.findPatient(patient_id, organization_id);
  if (!patient) throw notFound('errors.patient_not_found');
  const [sums, currency] = await Promise.all([repo.sumPatientBalance(patient_id, organization_id), repo.organizationCurrency(organization_id)]);
  return {
    billed: money(sums.billed),
    paid: money(sums.paid),
    credits: money(sums.credits),
    outstanding: money(sums.outstanding),
    credit_due: fromUnits(-toUnits(sums.credit_balance)),
    insurer_pending: money(sums.insurer_pending),
    currency,
  };
};

/**
 * v1.63.11 (MVP §12 rule 45): `GET /patients/:id/statement` - the account statement by doctor. Invoices Read: the whole statement; a doctor's `summary` scope gets only the
 * tables of the invoices attributed to them, with the share billed and the balance - never a payment, a paid figure, a credit note or another doctor's table.
 */
export const patientStatement = async (patient_id: string, actor: Actor, scope: Scope, q: { from?: string; to?: string } = {}) => {
  await markOverdue(actor.organization_id);
  const patient = await repo.findPatientHeader(patient_id, actor.organization_id);
  if (!patient) throw notFound('errors.patient_not_found');
  const settings = await settingsOrThrow(actor.organization_id);
  const limit = statementLimit();
  const rows = await repo.findForStatement(patient_id, actor.organization_id, {
    from: q.from ? parseDate(q.from) : undefined,
    to: q.to ? parseDate(q.to) : undefined,
    own_provider_id: scope === 'summary' ? actor.id : undefined,
    take: limit,
  });
  const truncated = rows.length > limit;
  const presented = rows.slice(0, limit);
  const applications = scope === 'all' && presented.length
    ? await applicationsFor(actor.organization_id, presented.map((row) => row.id))
    : [];
  const built = buildStatement(presented, scope, settings.timezone, applications, allowedBranchIds());
  return {
    patient: patientRef(patient),
    currency: await repo.organizationCurrency(actor.organization_id),
    period: { from: q.from ?? null, to: q.to ?? null },
    scope,
    // with `truncated` the totals cover only the rows shown (the print says so beside them)
    truncated,
    limit,
    generated_at: new Date().toISOString(),
    tables: built.tables,
    totals: built.totals,
  };
};

/** `GET /patients/:id/outstanding`: the invoices that still owe money (a doctor sees their own visits' invoices). */
export const patientOutstanding = async (patient_id: string, actor: Actor, scope: Scope, settlementTarget = false) => {
  await markOverdue(actor.organization_id);
  const patient = await repo.findPatient(patient_id, actor.organization_id);
  if (!patient) throw notFound('errors.patient_not_found');
  const rows = await repo.findOutstanding(patient_id, actor.organization_id, scope === 'summary' ? actor.id : undefined,
    settlementTarget ? allowedBranchIds() : undefined);
  return { items: rows.map(summaryOf), total: rows.length };
};

/** `GET /patients/:id/credit-notes`: the patient's credit notes with their invoice numbers; a doctor's summary scope sees none. */
export const patientCreditNotes = async (patient_id: string, actor: Actor, scope: Scope) => {
  const patient = await repo.findPatient(patient_id, actor.organization_id);
  if (!patient) throw notFound('errors.patient_not_found');
  if (scope === 'summary') return { items: [], total: 0 };
  const rows = await repo.findPatientCreditNotes(patient_id, actor.organization_id);
  return { items: rows.map((c) => ({ ...presentCreditNote(c), invoice_number: c.invoice.invoice_number })), total: rows.length };
};

// ---- Today board ---------------------------------------------------------------------------------------------------

/**
 * The invoice chip of each visit on the Today board: `{ id, status, patient_balance, source }`. 052 (MVP v1.50 §8 rule 21): the one
 * a visit shows among several (`shownInvoice`), with `source: 'visit'` — an open visit's sent bill as much as a closed one's draft
 * (the hook falls back to the check-in invoice, `source: 'check_in'`).
 */
export const todayInvoices = async (encounterIds: string[]) => {
  const out = new Map<string, { id: string; status: string; patient_balance: string; source: 'visit' }>();
  for (const [encounterId, list] of byEncounter(await repo.findLiveByEncounters(encounterIds))) {
    const shown = shownInvoice(list);
    if (shown) out.set(encounterId, { id: shown.id, status: shown.status, patient_balance: moneyOf(shown.patient_balance), source: 'visit' });
  }
  return out;
};

/** Rule 14 for each board card (its category and provider), in minor units — `null` = not set (049) — with the settings read. */
const boardFees = async (cards: { id: string; provider_id: string }[], categories: Map<string, { visit_category: VisitCategoryValue }>, organization_id: string) => {
  const [settings, providers] = await Promise.all([settingsOrThrow(organization_id), repo.findProviderFees([...new Set(cards.map((c) => c.provider_id))], organization_id)]);
  const feesOf = new Map(providers.map((p) => [p.id, p]));
  const fees = new Map<string, number | null>();
  for (const card of cards) {
    const category = categories.get(card.id)?.visit_category;
    if (category) fees.set(card.id, await feeFor(feesOf.get(card.provider_id), category, settings, card.id));
  }
  return { settings, fees };
};

/**
 * 037 (MVP v1.33 §8 rule 21): the consultation fee of each board card — rule 14 for the card's category and provider — which decides
 * whether the card offers *Check in and pay* (`"0.00"` = nothing to collect; 049: `null` = not set, see `fee_missing`).
 */
export const todayConsultationFees = async (cards: { id: string; provider_id: string }[], categories: Map<string, { visit_category: VisitCategoryValue }>, organization_id: string) => {
  const out = new Map<string, string | null>();
  if (cards.length === 0) return out;
  const { fees } = await boardFees(cards, categories, organization_id);
  for (const [id, fee] of fees) out.set(id, fee === null ? null : fromUnits(fee));
  return out;
};

/**
 * 049 (MVP v1.47 §8 rule 22, §5 SR5 a): `true` on each board card whose provider has no fee chosen for its category while the clinic
 * collects first — its check-in would be refused with `setup_required`, so the card says why instead of offering *Check in*.
 */
export const todayFeesMissing = async (cards: { id: string; provider_id: string }[], categories: Map<string, { visit_category: VisitCategoryValue }>, organization_id: string) => {
  const out = new Map<string, boolean>();
  if (cards.length === 0) return out;
  const { settings, fees } = await boardFees(cards, categories, organization_id);
  if (!settings.checkin_payment_required || !(await billingEntitled(organization_id))) return out;
  for (const [id, fee] of fees) out.set(id, fee === null);
  return out;
};

/**
 * 041 (MVP v1.40 §8 rule 25): *Fee taken by* — each appointment's check-in invoice payments and refunds with their recorder,
 * `[]` for an appointment without one. Only for Payments Read holders (the hook checks the grant).
 */
export const todayFeePayments = async (appointmentIds: string[]) => {
  const out = new Map<string, unknown[]>(appointmentIds.map((id) => [id, []]));
  for (const p of await repo.findCheckInPayments(appointmentIds)) {
    out.get(p.invoice.appointment_id as string)?.push({
      id: p.id, kind: p.kind, amount: moneyOf(p.amount), payment_method: p.payment_method, paid_at: p.created_at,
      received_by: { ...personRef(p.receiver), employee_number: p.receiver.employee_number },
    });
  }
  return out;
};

/**
 * 037 (MVP v1.33 §8 rule 21): the live check-in invoice of each appointment on the board — `{ id, status, patient_balance }`, the
 * balance left out for a doctor's summary view (the chip shows the state only).
 */
export const todayCheckIns = async (appointmentIds: string[], scope: Scope) => {
  const rows = await repo.findLiveByAppointments(appointmentIds);
  return new Map(
    rows.map((r) => [r.appointment_id as string, scope === 'summary' ? { id: r.id, status: r.status } : { id: r.id, status: r.status, patient_balance: moneyOf(r.patient_balance) }])
  );
};

// ---- invoicing a treatment plan (US6) ---------------------------------------------------------------------------------

export interface PlanInvoiceInput {
  scope: 'plan' | 'phase' | 'items';
  phase_id?: string;
  planned_procedure_ids?: string[];
}

type PlanDetail = Awaited<ReturnType<typeof treatmentPlanService.getPlan>>;
type PlanItem = PlanDetail['phases'][number]['procedures'][number];

export interface SkippedItem {
  planned_procedure_id: string;
  name: string;
  reason: 'already_invoiced' | 'cancelled';
}

/**
 * `POST /treatment-plans/:id/invoices` (R9, rule 13): a draft for the chosen part of an accepted plan at the items' final
 * (accepted) prices, one line per item. Items already on a live invoice — directly, through the copy they were amended from, or
 * through the visit procedure that completed them — are skipped and listed; with nothing left the answer is 409.
 */
export const invoiceForPlan = async (planId: string, input: PlanInvoiceInput, actor: Actor, meta: RequestMeta) => {
  const plan = await treatmentPlanService.getPlan(planId, actor);
  if (!BILLABLE_PLAN_STATUSES.includes(plan.status)) throw conflict('invoice.plan_not_billable');
  const patient = await requireActivePatient(plan.patient.id, actor.organization_id);
  const settings = await settingsOrThrow(actor.organization_id);
  // 057 (MVP v1.57 §12): a fixed-price plan is billed by its agreement, never item by item.
  if (plan.pricing_mode === 'fixed_plan') return invoiceForFixedPlan(plan, input, patient, settings, actor, meta);

  const all = plan.phases.flatMap((phase) => phase.procedures.map((item) => ({ phase_id: phase.id, item })));
  let chosen = all;
  if (input.scope === 'phase') {
    if (!plan.phases.some((p) => p.id === input.phase_id)) throw fieldError('phase_id', 'validation.invalid_value');
    chosen = all.filter((x) => x.phase_id === input.phase_id);
  } else if (input.scope === 'items') {
    const ids = new Set(input.planned_procedure_ids ?? []);
    if (ids.size === 0 || [...ids].some((id) => !all.some((x) => x.item.id === id))) throw fieldError('planned_procedure_ids', 'validation.invalid_value');
    chosen = all.filter((x) => ids.has(x.item.id));
  }

  const items: PlanItem[] = chosen.map((x) => x.item);
  const services = await repo.findServices(items.map((i) => i.service?.id).filter((id): id is string => !!id), actor.organization_id);
  const day = nowInZone(settings.timezone).date;
  const snapshot = await snapshotOn(patient, actor.organization_id, day, settings);

  const skipped: SkippedItem[] = [];
  // What is already billed is read under the patient's billing lock, in the transaction that writes the lines (review fix 9).
  const build = async (tx: repo.Tx) => {
    const billed = await billedPlanItems(items, tx);
    const lines: NewLine[] = [];
    for (const item of items) {
      if (item.status === 'cancelled') {
        // A whole-plan or phase invoice quietly leaves cancelled work out; an item asked for by name is reported.
        if (input.scope === 'items') skipped.push({ planned_procedure_id: item.id, name: item.name, reason: 'cancelled' });
        continue;
      }
      if (billed.has(item.id)) {
        skipped.push({ planned_procedure_id: item.id, name: item.name, reason: 'already_invoiced' });
        continue;
      }
      const service = services.find((s) => s.id === item.service?.id);
      lines.push({
        service_id: item.service?.id ?? null, procedure_id: null, planned_procedure_id: item.id, line_kind: service?.line_kind ?? 'procedure', description: item.name,
        quantity: 1, unit_price: money(item.final_price), discount: zero(), tooth_number: item.tooth_number, vat_exempt: service?.vat_exempt ?? false,
      });
    }
    if (lines.length === 0) throw conflict('invoice.nothing_to_invoice');
    // #734: the plan's own lines are held to the exclusive-group rule the manual add on this draft already asks.
    const clash = planGroupClash(lines, services);
    if (clash) throw planGroupRefusal(clash);
    return lines;
  };

  const invoice = await persistDraft(
    { organization_id: actor.organization_id, branch_id: invoiceBranch(patient.branch_id, actor), patient_id: patient.id, encounter_id: null, treatment_plan_id: plan.id, invoice_date: day, created_by: actor.id },
    snapshot,
    build
  );
  await recordCreate(invoice, actor, meta);
  return { ...(await detailOf(invoice.id, actor.organization_id, 'all')), skipped };
};

/**
 * 057: what a fixed-price plan has been billed, net of VAT, in minor units - for the whole plan (`null`) or one phase: its live `plan_agreement`
 * lines minus the net of their credit notes (a credit note belongs to the phase of its invoice's single line).
 */
const agreementBilled = async (tx: repo.Tx, planId: string) => {
  const { lines, credits } = await repo.sumAgreementBilled(tx, planId);
  const creditOf = new Map<string, number>();
  for (const c of credits) creditOf.set(c.invoice_id, (creditOf.get(c.invoice_id) ?? 0) + toUnits(c.net));
  const perInvoice = new Map<string, number>();
  for (const l of lines) perInvoice.set(l.invoice_id, (perInvoice.get(l.invoice_id) ?? 0) + 1);
  return (phaseId: string | null) => {
    let sum = 0;
    for (const l of lines) if (phaseId === null || l.phase_id === phaseId) sum += toUnits(l.total) - (creditOf.get(l.invoice_id) ?? 0) / (perInvoice.get(l.invoice_id) ?? 1);
    return Math.round(sum);
  };
};

/**
 * Owner review 2026-10-31: the VAT actually billed on a fixed plan so far, in minor units - the tax of its live `plan_agreement` lines minus the
 * tax of their credit notes. It is shown next to the net figures and never enters the cap (the cap is on the net, before VAT).
 */
const agreementVatBilled = async (tx: repo.Tx, planId: string) => {
  const { lines, credits } = await repo.sumAgreementBilled(tx, planId);
  return Math.round(lines.reduce((sum, l) => sum + toUnits(l.tax), 0) - credits.reduce((sum, c) => sum + toUnits(c.tax), 0));
};

/**
 * 057 (MVP v1.57 §12, FR-004 / FR-005; owner decisions #3, #12): bills a fixed-price plan by its agreement. Schedule `full`: scope `plan`, one
 * `plan_agreement` line for the agreed total minus what is already billed. Schedule `by_phase`: scope `phase`, one line for that phase's amount
 * minus what is billed for it. Cash only - no insurer share whatever the patient's coverage. Under a row lock on the plan (taken after the patient's
 * billing lock): nothing above the agreed total is ever billed, a repeated request finds nothing remaining (409 `plan.agreement_exceeded`), and
 * two desks at once cannot both bill it. A credit note, like a cancelled invoice, frees the amount again.
 */
const invoiceForFixedPlan = async (
  plan: PlanDetail, input: PlanInvoiceInput, patient: { id: string; branch_id: string; nationality: string | null }, settings: BillingSettings, actor: Actor, meta: RequestMeta
) => {
  const agreement = plan.agreement;
  if (!agreement || agreement.pricing_mode !== 'fixed_plan') throw conflict('invoice.plan_not_billable');
  const byPhase = agreement.billing_schedule === 'by_phase';
  if (byPhase ? input.scope !== 'phase' : input.scope !== 'plan') throw new AppError(400, 'plan.scope_not_allowed', [{ field: 'scope', key: 'plan.scope_not_allowed' }]);
  const phaseAmount = byPhase ? agreement.phase_amounts?.find((p) => p.phase_id === input.phase_id) : null;
  if (byPhase && !phaseAmount) throw fieldError('phase_id', 'validation.invalid_value');
  const phase = byPhase ? plan.phases.find((p) => p.id === input.phase_id) : null;
  const agreedUnits = toUnits(agreement.agreed_total);
  const targetUnits = byPhase ? toUnits((phaseAmount as { amount: string }).amount) : agreedUnits;

  const day = nowInZone(settings.timezone).date;
  const snapshot = await snapshotOn(patient, actor.organization_id, day, settings, 'cash');
  const build = async (tx: repo.Tx) => {
    await repo.lockPlanRow(tx, plan.id);
    const billedOf = await agreementBilled(tx, plan.id);
    const billedUnits = billedOf(byPhase ? (input.phase_id as string) : null);
    const remaining = targetUnits - billedUnits;
    if (remaining <= 0) {
      const shown = (units: number) => `${agreement.currency} ${Number(fromUnits(units)).toLocaleString('en-US', { minimumFractionDigits: clinicDigits(), maximumFractionDigits: clinicDigits() })}`;
      throw new AppError(409, 'plan.agreement_exceeded', undefined, { agreed_total: shown(targetUnits), billed: shown(billedUnits), remaining: shown(Math.max(remaining, 0)) });
    }
    return [
      {
        service_id: null, procedure_id: null, planned_procedure_id: null, line_kind: 'plan_agreement', quantity: 1, unit_price: fromUnits(remaining), discount: zero(), tooth_number: null, vat_exempt: false,
        description: phase ? `${plan.plan_number} — ${phase.name}` : `${plan.plan_number} — agreed price`,
        plan_agreement_id: agreement.id, treatment_phase_id: phase?.id ?? null,
      } satisfies NewLine,
    ];
  };
  const invoice = await persistDraft(
    { organization_id: actor.organization_id, branch_id: invoiceBranch(patient.branch_id, actor), patient_id: patient.id, encounter_id: null, treatment_plan_id: plan.id, invoice_date: day, created_by: actor.id },
    snapshot,
    build
  );
  await recordCreate(invoice, actor, meta);
  return { ...(await detailOf(invoice.id, actor.organization_id, 'all')), skipped: [] as SkippedItem[] };
};

/**
 * The plan items already on a live invoice (rule 21, review fix 2): directly, through any item they were amended from (the
 * whole `source_planned_procedure_id` chain), or through the visit procedure that completed them.
 */
const billedPlanItems = async (items: Pick<PlanItem, 'id' | 'procedure'>[], tx?: repo.Tx): Promise<Set<string>> => {
  const chains = await repo.findPlannedChains(items.map((i) => i.id), tx);
  const [billedPlanned, billedProcedures] = await Promise.all([
    repo.findBilledPlannedIds([...new Set([...chains.values()].flat())], undefined, tx),
    repo.findBilledProcedureIds(items.map((i) => i.procedure?.id).filter((id): id is string => !!id), undefined, tx),
  ]);
  return new Set(
    items.filter((i) => (chains.get(i.id) ?? [i.id]).some((id) => billedPlanned.has(id)) || (!!i.procedure && billedProcedures.has(i.procedure.id))).map((i) => i.id)
  );
};

/**
 * `GET /treatment-plans/:id/invoices`: the plan's invoices with billed / paid / remaining over the issued ones, and the ids of
 * its items already on a live invoice (the *Invoice plan…* dialog disables them). A doctor (summary scope) gets the figures
 * without the list.
 */
export const planInvoices = async (planId: string, actor: Actor, scope: Scope) => {
  const plan = await treatmentPlanService.getPlan(planId, actor);
  const items = plan.phases.flatMap((phase) => phase.procedures);
  const [sums, currency, page, billed] = await Promise.all([
    repo.sumPlanInvoices(plan.id, actor.organization_id),
    repo.organizationCurrency(actor.organization_id),
    // 037 (rule 31): a doctor (summary) sees the invoices of their own plan — rows without payments; another doctor's plan, none.
    scope === 'summary' && plan.provider?.id !== actor.id ? Promise.resolve([]) : repo.findMany({ organization_id: actor.organization_id, treatment_plan_id: plan.id }, 0, 100),
    billedPlanItems(items),
  ]);
  const cents = (v: string) => toUnits(v);
  // 057 (MVP v1.57 §12, FR-007): a fixed-price plan shows what it agreed, what is billed (net of VAT) and what is left to bill, per phase too.
  let agreement = null;
  if (plan.pricing_mode === 'fixed_plan' && plan.agreement) {
    const plain = await repo.plainClient();
    const billedOf = await agreementBilled(plain, plan.id);
    const vatBilled = await agreementVatBilled(plain, plan.id);
    const total = toUnits(plan.agreement.agreed_total);
    // Owner review 2026-10-31: the agreed price is BEFORE VAT; its VAT and total depend on the patient (citizen exemption), so they are shown "for this patient now".
    const [patient, settings] = await Promise.all([repo.findPatient(plan.patient.id, actor.organization_id), settingsOrThrow(actor.organization_id)]);
    const country = patient ? await repo.branchCountry(patient.branch_id) : null;
    const exempt = settings.vat_exempt_citizens && !!patient?.nationality && !!country && patient.nationality === country;
    const rate = Number(settings.vat_rate);
    const agreedVat = taxOf(total, rate, exempt);
    const phases = (plan.agreement.phase_amounts ?? []).map((p) => ({ phase_id: p.phase_id, amount: p.amount, billed: fromUnits(billedOf(p.phase_id)), remaining: fromUnits(Math.max(toUnits(p.amount) - billedOf(p.phase_id), 0)) }));
    agreement = {
      version: plan.agreement.version,
      billing_schedule: plan.agreement.billing_schedule,
      agreed_total: fromUnits(total),
      billed_net: fromUnits(billedOf(null)),
      remaining_to_bill: fromUnits(Math.max(total - billedOf(null), 0)),
      // The VAT really billed so far (separate from the net) and the total including it.
      vat_billed: fromUnits(vatBilled),
      total_billed: fromUnits(billedOf(null) + vatBilled),
      vat_now: { vat_rate: settings.vat_rate.toString(), exempt, agreed_vat: fromUnits(agreedVat), agreed_total_incl_vat: fromUnits(total + agreedVat) },
      phases,
    };
  }
  return {
    agreement,
    invoices: page.map(summaryOf),
    billed: money(sums.billed),
    paid: fromUnits(cents(sums.patient_paid) + cents(sums.insurer_paid)),
    remaining: fromUnits(cents(sums.patient_balance) + cents(sums.insurer_balance)),
    currency,
    invoiced_item_ids: items.filter((i) => billed.has(i.id)).map((i) => i.id),
  };
};

