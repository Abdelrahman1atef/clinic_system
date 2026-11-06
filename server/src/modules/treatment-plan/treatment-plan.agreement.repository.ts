/**
 * 057 (MVP v1.57 §11): the pricing agreement of a treatment plan — reads and the one write (version 1 at acceptance). Prisma for
 * agreements lives here (constitution VI); billing's own reads of the agreement's lines are in the invoice repository.
 */
import { Prisma } from '@prisma/client';
import prisma from '../../config/db';

type Tx = Prisma.TransactionClient;

/** The clinic's currency and VAT settings of today (the agreement keeps them as a snapshot). */
export const findOrganizationBilling = (organization_id: string) =>
  prisma.organization.findUnique({ where: { id: organization_id }, select: { currency: true, vat_rate: true, vat_exempt_citizens: true } });

export interface NewAgreement {
  organization_id?: string;
  treatment_plan_id: string;
  version: number;
  pricing_mode: 'per_session' | 'fixed_plan';
  agreed_total: string;
  currency: string;
  billing_schedule: 'full' | 'by_phase' | null;
  phase_amounts: { phase_id: string; amount: string }[] | null;
  vat_snapshot: { vat_rate: string; vat_exempt_citizens: boolean };
  accepted_by: string;
  reason?: string | null;
}

/** Writes an agreement version and the plan's pricing mode in the acceptance's transaction. */
export const createAgreement = async (tx: Tx, data: NewAgreement) => {
  const created = await tx.planAgreement.create({
    data: {
      treatment_plan_id: data.treatment_plan_id,
      version: data.version,
      pricing_mode: data.pricing_mode,
      agreed_total: data.agreed_total,
      currency: data.currency,
      billing_schedule: data.billing_schedule,
      phase_amounts: data.phase_amounts ?? Prisma.DbNull,
      vat_snapshot: data.vat_snapshot,
      accepted_by: data.accepted_by,
      reason: data.reason ?? null,
    },
  });
  await tx.treatmentPlan.update({ where: { id: data.treatment_plan_id }, data: { pricing_mode: data.pricing_mode } });
  return created;
};

/** The live agreement (latest version, not superseded) of a plan, if it has one (plans accepted before v1.57 have none). */
export const findLiveAgreement = (treatment_plan_id: string) =>
  prisma.planAgreement.findFirst({ where: { treatment_plan_id, superseded_at: null }, orderBy: { version: 'desc' } });

/** The pricing mode of these plans (billing: a visit's planned items of a fixed plan are covered by its agreement). */
export const findPricingModes = (plan_ids: string[]) =>
  prisma.treatmentPlan.findMany({ where: { id: { in: plan_ids } }, select: { id: true, pricing_mode: true } });
