import { Prisma } from '@prisma/client';
import prisma from '../../config/db';
import { nextSequence } from '../../shared/sequence';
import { roundMoney } from '../../shared/money';
import {
  PLAN_NUMBER_PREFIX, PLAN_NUMBER_WIDTH, SEQUENCE_NAME,
  derivePhaseStatus, derivePlanStatus, isClosedPlan,
  type ItemStatus, type PlanStatus,
} from './treatment-plan.constants';

type Tx = Prisma.TransactionClient;

/** The only file touching Prisma for treatment plans (constitution VI). */

const PATIENT_SUMMARY_SELECT = {
  id: true, patient_number: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true, status: true,
} as const;

const NAME_SELECT = { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true, is_provider: true } as const;

export const findPatient = (id: string, organization_id: string) =>
  prisma.patient.findFirst({ where: { id, branch: { organization_id } } });

export const findEncounter = (id: string, organization_id: string) =>
  prisma.encounter.findFirst({ where: { id, branch: { organization_id } } });

export const findService = (id: string, branch_id: string) => prisma.service.findFirst({ where: { id, branch_id } });

export const findProvider = (id: string, organization_id: string) => prisma.user.findFirst({ where: { id, organization_id } });

/** Spec research R14 — the whole aggregate in one query (patient, provider, origin encounter,
 * amendment links, phases -> items with service/provider/procedure) — SC-007. */
export const PLAN_DETAIL_INCLUDE = {
  patient: { select: PATIENT_SUMMARY_SELECT },
  provider: { select: NAME_SELECT },
  encounter: { select: { id: true, encounter_number: true } },
  amends: { select: { id: true, plan_number: true, status: true, accepted_at: true } },
  amendments: { select: { id: true, plan_number: true, status: true, accepted_at: true }, orderBy: { created_at: 'desc' as const } },
  phases: {
    where: { deleted_at: null },
    orderBy: { sort_order: 'asc' as const },
    include: {
      procedures: {
        where: { deleted_at: null },
        orderBy: { sort_order: 'asc' as const },
        include: {
          service: { select: { id: true, name: true } },
          provider: { select: NAME_SELECT },
          procedure: { select: { id: true, encounter_id: true, encounter: { select: { encounter_number: true } } } },
          source: { select: { id: true, status: true } },
        },
      },
    },
  },
} as const;

export const findPlan = (id: string, organization_id: string) =>
  prisma.treatmentPlan.findFirst({ where: { id, branch: { organization_id } }, include: PLAN_DETAIL_INCLUDE });

export const findPlanRaw = (id: string, organization_id: string) =>
  prisma.treatmentPlan.findFirst({ where: { id, branch: { organization_id } } });

export const findPhase = (id: string, organization_id: string) =>
  prisma.treatmentPhase.findFirst({
    where: { id, deleted_at: null, treatment_plan: { branch: { organization_id } } },
    include: { treatment_plan: true },
  });

export const findItem = (id: string, organization_id: string) =>
  prisma.plannedProcedure.findFirst({
    where: { id, deleted_at: null, treatment_phase: { treatment_plan: { branch: { organization_id } } } },
    include: { treatment_phase: { include: { treatment_plan: true } } },
  });

/** Spec research R9 — `TP-` + 5-digit zero-padded, per-organisation counter (patient/encounter pattern). */
export const nextPlanNumber = async (organization_id: string): Promise<string> => {
  const value = await nextSequence(organization_id, SEQUENCE_NAME);
  return `${PLAN_NUMBER_PREFIX}${String(value).padStart(PLAN_NUMBER_WIDTH, '0')}`;
};

/** Spec research R4 — locks the plan row before every recompute so two concurrent writers (e.g. two
 * procedures completing the last two items of a plan) serialise instead of racing the auto-completion. */
export const withPlanLock = <T>(planId: string, fn: (tx: Tx) => Promise<T>): Promise<T> =>
  prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM treatment_plans WHERE id = ${planId}::uuid FOR UPDATE`;
    return fn(tx);
  });

export interface RecomputeResult {
  before: PlanStatus;
  after: PlanStatus;
  discountClamped: boolean;
}

/**
 * Spec research R8/R4 — recomputes phase statuses, plan totals and plan status from the persisted
 * items, inside the caller's locked transaction. `clampDiscount` reduces a plan discount that would
 * otherwise exceed the new estimated total (FR-005) instead of refusing the write.
 */
export const recompute = async (tx: Tx, planId: string, opts: { clampDiscount?: boolean } = {}): Promise<RecomputeResult> => {
  const plan = await tx.treatmentPlan.findUniqueOrThrow({
    where: { id: planId },
    include: {
      phases: { where: { deleted_at: null }, include: { procedures: { where: { deleted_at: null } } } },
      amendments: { select: { accepted_at: true } },
    },
  });

  for (const phase of plan.phases) {
    const status = derivePhaseStatus(phase.procedures.map((p) => ({ status: p.status as ItemStatus })));
    if (status !== phase.status) {
      await tx.treatmentPhase.update({ where: { id: phase.id }, data: { status } });
    }
  }

  const allItems = plan.phases.flatMap((ph) => ph.procedures);
  const nonCancelled = allItems.filter((i) => i.status !== 'cancelled');
  const totalEstimated = roundMoney(nonCancelled.reduce((sum, i) => sum + Number(i.final_price), 0));

  let totalDiscount = Number(plan.total_discount);
  let discountClamped = false;
  if (opts.clampDiscount && totalDiscount > totalEstimated) {
    totalDiscount = totalEstimated;
    discountClamped = true;
  }
  const totalFinal = Math.max(0, roundMoney(totalEstimated - totalDiscount));

  const closed = isClosedPlan({ status: plan.status as PlanStatus, amendments: plan.amendments });
  const newStatus = derivePlanStatus(plan.status as PlanStatus, allItems.map((i) => ({ status: i.status as ItemStatus })), { closed });

  const data: Prisma.TreatmentPlanUncheckedUpdateInput = {
    total_estimated: totalEstimated,
    total_discount: totalDiscount,
    total_final: totalFinal,
    status: newStatus,
  };
  if (newStatus === 'completed' && plan.status !== 'completed') data.completed_at = new Date();
  if (newStatus !== 'completed' && plan.status === 'completed') data.completed_at = null;

  await tx.treatmentPlan.update({ where: { id: planId }, data });

  return { before: plan.status as PlanStatus, after: newStatus, discountClamped };
};
