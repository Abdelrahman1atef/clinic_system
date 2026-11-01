/**
 * 057 (MVP v1.57 §11, FR-001–FR-003; owner decisions 2026-10-30 #3, #11, #12): the pricing agreement chosen when a treatment plan is
 * accepted — per session (every plan before v1.57, and the default) or one fixed price, billed in full or phase by phase. Version 1 is
 * written at acceptance for both modes (per session keeps the plan total as a reference only). The agreed total and the phase amounts
 * are net of VAT (the invoice adds VAT as for any service line). A plan accepted before v1.57 has no agreement and reads as per session.
 */
import { validationError, type FieldFailure } from '../../shared/errors';
import { amount, clinicDigits, fromUnits, toUnits } from '../../shared/currency-context';
import { hasAtMostDigits } from '../../shared/currency-units';
import * as repo from './treatment-plan.agreement.repository';

export const PRICING_MODES = ['per_session', 'fixed_plan'] as const;
export const BILLING_SCHEDULES = ['full', 'by_phase'] as const;
export type PricingMode = (typeof PRICING_MODES)[number];
export type BillingSchedule = (typeof BILLING_SCHEDULES)[number];

export interface AgreementInput {
  pricing_mode?: PricingMode;
  agreed_total?: string | number | null;
  billing_schedule?: BillingSchedule | null;
  phase_amounts?: { phase_id: string; amount: string | number }[] | null;
}

/** What acceptance needs of the plan: its total and its live phases with their final prices (the defaults). */
export interface PlanForAgreement {
  id: string;
  total_final: { toString(): string };
  phases: { id: string; procedures: { status: string; final_price: { toString(): string } }[] }[];
}

const fail = (field: string, key: string): never => {
  throw validationError([{ field, key } satisfies FieldFailure]);
};

const isMoney = (value: unknown): value is string | number =>
  (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) || (typeof value === 'number' && Number.isFinite(value));

/**
 * By-phase defaults (R7): the agreed total split in proportion to each phase's final prices, rounded to the currency's digits with the
 * remainder on the last phase; equal parts when the phases have no price at all.
 */
export const defaultPhaseAmounts = (plan: PlanForAgreement, agreedUnits: number): { phase_id: string; amount: number }[] => {
  const weights = plan.phases.map((p) => p.procedures.filter((i) => i.status !== 'cancelled').reduce((sum, i) => sum + toUnits(i.final_price.toString()), 0));
  const all = weights.reduce((a, b) => a + b, 0);
  const out = plan.phases.map((p, i) => ({ phase_id: p.id, amount: all > 0 ? Math.floor((agreedUnits * weights[i]) / all) : Math.floor(agreedUnits / Math.max(plan.phases.length, 1)) }));
  const rest = agreedUnits - out.reduce((a, b) => a + b.amount, 0);
  if (out.length > 0) out[out.length - 1].amount += rest;
  return out;
};

/** Validates the acceptance's pricing choice and returns the agreement version 1 (nothing is written here). */
export const buildAgreement = async (plan: PlanForAgreement, input: AgreementInput, actor: { id: string; organization_id: string }): Promise<repo.NewAgreement> => {
  const mode: PricingMode = input.pricing_mode ?? 'per_session';
  const org = await repo.findOrganizationBilling(actor.organization_id);
  const vat_snapshot = { vat_rate: org?.vat_rate.toString() ?? '0', vat_exempt_citizens: org?.vat_exempt_citizens ?? false };
  const base = { treatment_plan_id: plan.id, version: 1, currency: org?.currency ?? 'SAR', vat_snapshot, accepted_by: actor.id };
  const digits = clinicDigits();

  if (mode === 'per_session') {
    if (input.billing_schedule) fail('billing_schedule', 'treatment_plan.agreement_schedule_not_allowed');
    if (input.phase_amounts && input.phase_amounts.length > 0) fail('phase_amounts', 'treatment_plan.agreement_schedule_not_allowed');
    // The plan total is a reference only — per-session billing is unchanged.
    return { ...base, pricing_mode: 'per_session', agreed_total: fromUnits(toUnits(plan.total_final.toString())), billing_schedule: null, phase_amounts: null };
  }

  let agreedUnits: number;
  if (input.agreed_total === undefined || input.agreed_total === null || input.agreed_total === '') agreedUnits = toUnits(plan.total_final.toString());
  else {
    if (!isMoney(input.agreed_total) || Number(input.agreed_total) < 0 || !hasAtMostDigits(input.agreed_total, digits)) fail('agreed_total', 'treatment_plan.agreement_total_invalid');
    agreedUnits = toUnits(input.agreed_total);
  }
  const schedule = input.billing_schedule;
  if (!schedule || !(BILLING_SCHEDULES as readonly string[]).includes(schedule)) return fail('billing_schedule', 'treatment_plan.agreement_schedule_required');

  if (schedule === 'full') {
    if (input.phase_amounts && input.phase_amounts.length > 0) fail('phase_amounts', 'treatment_plan.agreement_schedule_not_allowed');
    return { ...base, pricing_mode: 'fixed_plan', agreed_total: fromUnits(agreedUnits), billing_schedule: 'full', phase_amounts: null };
  }

  // By phase: one amount per live phase, each at the currency's digits, adding up to the agreed total (defaults in proportion).
  if (plan.phases.length === 0) fail('billing_schedule', 'treatment_plan.agreement_no_phases');
  const given = input.phase_amounts && input.phase_amounts.length > 0 ? input.phase_amounts : null;
  let amounts: { phase_id: string; amount: number }[];
  if (!given) amounts = defaultPhaseAmounts(plan, agreedUnits);
  else {
    const ids = new Set(plan.phases.map((p) => p.id));
    const seen = new Set<string>();
    amounts = given.map((row) => {
      if (!ids.has(row.phase_id) || seen.has(row.phase_id)) return fail('phase_amounts', 'treatment_plan.agreement_phase_amounts_invalid');
      seen.add(row.phase_id);
      if (!isMoney(row.amount) || Number(row.amount) < 0 || !hasAtMostDigits(row.amount, digits)) return fail('phase_amounts', 'treatment_plan.agreement_phase_amounts_invalid');
      return { phase_id: row.phase_id, amount: toUnits(row.amount) };
    });
    if (seen.size !== ids.size) fail('phase_amounts', 'treatment_plan.agreement_phase_amounts_invalid');
  }
  if (amounts.reduce((sum, a) => sum + a.amount, 0) !== agreedUnits) fail('phase_amounts', 'treatment_plan.agreement_phase_sum');
  return {
    ...base,
    pricing_mode: 'fixed_plan',
    agreed_total: fromUnits(agreedUnits),
    billing_schedule: 'by_phase',
    phase_amounts: amounts.map((a) => ({ phase_id: a.phase_id, amount: fromUnits(a.amount) })),
  };
};

/** The live agreement as the plan read shows it (`null` for a plan accepted before v1.57). */
export const agreementOf = async (plan_id: string) => {
  const row = await repo.findLiveAgreement(plan_id);
  if (!row) return null;
  return {
    id: row.id,
    version: row.version,
    pricing_mode: row.pricing_mode,
    agreed_total: amount(row.agreed_total),
    currency: row.currency,
    billing_schedule: row.billing_schedule,
    phase_amounts: (row.phase_amounts as { phase_id: string; amount: string }[] | null) ?? null,
    accepted_at: row.accepted_at,
    accepted_by: row.accepted_by,
  };
};
