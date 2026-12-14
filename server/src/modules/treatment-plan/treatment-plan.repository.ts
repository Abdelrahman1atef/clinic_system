import { Prisma } from '@prisma/client';
import prisma from '../../config/db';
import { nextSequence } from '../../shared/sequence';
import { roundMoney } from '../../shared/money';
import { lockCareEpisodeForEncounter } from '../care-episode/care-episode.lock';
import { beforeTimestamp, type TimelinePage } from '../../shared/timeline-page';
import {
  DRAWN_PLAN_STATUSES, OPEN_ITEM_STATUSES,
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
    // 013 B011-3: phases are re-ordered by sort_order; ties (legacy or concurrent moves) fall back to creation order.
    orderBy: [{ sort_order: 'asc' }, { phase_number: 'asc' }] as Prisma.TreatmentPhaseOrderByWithRelationInput[],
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
    include: {
      treatment_phase: { include: { treatment_plan: true } },
      procedure: { select: { id: true, encounter_id: true, encounter: { select: { encounter_number: true } } } },
    },
  });

/** 011 US3 (R3/R4) — the item currently marked complete by this procedure, if any. */
export const findItemByProcedureId = (procedure_id: string, organization_id: string, tx: Tx = prisma) =>
  tx.plannedProcedure.findFirst({
    where: { procedure_id, deleted_at: null, treatment_phase: { treatment_plan: { branch: { organization_id } } } },
    include: { treatment_phase: { include: { treatment_plan: true } } },
  });

/** 011 US3 — every item completed by a procedure of this encounter (`onEncounterCancelled`). */
export const findItemsByEncounter = (encounter_id: string) =>
  prisma.plannedProcedure.findMany({
    where: { deleted_at: null, procedure: { encounter_id } },
    include: { treatment_phase: { include: { treatment_plan: true } } },
  });

/** 011 US3 — the procedure a manual completion wants to link, with just enough to validate it. */
export const findProcedureForLink = (id: string, organization_id: string, db: Tx | typeof prisma = prisma) =>
  db.procedure.findFirst({
    where: { id, encounter: { branch: { organization_id } } },
    include: { encounter: { select: { id: true, status: true } } },
  });

export const updateProcedureLink = (tx: Tx, id: string, data: { planned_procedure_id: string; treatment_plan_id: string }) =>
  tx.procedure.update({ where: { id }, data });

/** v1.63.8 (spec §12 rule 44): the state billing's guard needs before a procedure is relinked to a plan item (the second writer of a procedure's plan link). */
export const findProcedureForGuard = (tx: Tx, id: string) => tx.procedure.findUnique({ where: { id }, select: { id: true, planned_procedure_id: true, status: true } });

/** 011 US4 (T046) — light projection for the patient timeline (no phases/items). */
export const findPlansForTimeline = (patient_id: string, organization_id: string, page: TimelinePage) =>
  prisma.treatmentPlan.findMany({
    where: { patient_id, branch: { organization_id }, ...beforeTimestamp<Prisma.TreatmentPlanWhereInput>('created_at', 'treatment_plan', page) },
    select: { id: true, plan_number: true, title: true, status: true, created_at: true },
    orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
    take: page.limit,
  });

/**
 * 021 hub summary: the patient's open plans (not completed or cancelled) with the status of each live item, for
 * the completed / total counts (cancelled items are not counted, as in the patient's plan list).
 */
export const findActivePlans = (patient_id: string, organization_id: string) =>
  prisma.treatmentPlan.findMany({
    where: { patient_id, branch: { organization_id }, status: { notIn: ['completed', 'cancelled'] } },
    select: {
      id: true,
      plan_number: true,
      title: true,
      status: true,
      created_at: true,
      phases: { where: { deleted_at: null }, select: { procedures: { where: { deleted_at: null }, select: { status: true } } } },
    },
    orderBy: { created_at: 'desc' },
  });

/** 011 US5 (T051, research R12) — open items with a tooth, of the patient's presented/accepted/
 * in_progress plans, for the odontogram planned layer. */
export const findPlannedToothItems = (patient_id: string, organization_id: string) =>
  prisma.plannedProcedure.findMany({
    where: {
      deleted_at: null,
      tooth_number: { not: null },
      status: { in: OPEN_ITEM_STATUSES as unknown as ItemStatus[] },
      treatment_phase: {
        deleted_at: null,
        treatment_plan: {
          patient_id,
          branch: { organization_id },
          status: { in: DRAWN_PLAN_STATUSES as unknown as PlanStatus[] },
        },
      },
    },
    orderBy: [
      { treatment_phase: { treatment_plan: { created_at: 'asc' as const } } },
      { treatment_phase: { sort_order: 'asc' as const } },
      { sort_order: 'asc' as const },
    ],
    select: {
      id: true,
      tooth_number: true,
      tooth_surfaces: true,
      dental_kind: true,
      name: true,
      status: true,
      scheduled_date: true,
      treatment_phase: { select: { treatment_plan: { select: { id: true, plan_number: true } } } },
    },
  });

/** 021 tooth history: every live item on these teeth, of any plan — cancelled ones too (shown with their state). */
export const findToothItems = (patient_id: string, organization_id: string, teeth: readonly number[]) =>
  prisma.plannedProcedure.findMany({
    where: {
      deleted_at: null,
      tooth_number: { in: [...teeth] },
      treatment_phase: { deleted_at: null, treatment_plan: { patient_id, branch: { organization_id } } },
    },
    select: {
      id: true, tooth_number: true, tooth_surfaces: true, dental_kind: true, name: true, status: true, scheduled_date: true, completed_date: true, created_at: true,
      treatment_phase: { select: { treatment_plan: { select: { id: true, plan_number: true, title: true, status: true } } } },
    },
    orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
  });

export const findPlansForPatient = (patient_id: string, organization_id: string) =>
  prisma.treatmentPlan.findMany({
    where: { patient_id, branch: { organization_id } },
    orderBy: { created_at: 'desc' as const },
    include: PLAN_DETAIL_INCLUDE,
  });

export interface PlanCreateData {
  branch_id: string;
  patient_id: string;
  provider_id: string;
  encounter_id: string | null;
  plan_number: string;
  title: string;
  description: string | null;
  notes: string | null;
  total_discount: number;
}

export const createPlan = (data: PlanCreateData, tx: Tx | typeof prisma = prisma) => tx.treatmentPlan.create({ data });

/** 011 US6 (T058) — creates the amendment draft inside the caller's locked transaction. */
export const createPlanTx = (tx: Tx, data: PlanCreateData & { amends_plan_id: string }) => tx.treatmentPlan.create({ data });

const PLAN_LIST_INCLUDE = {
  patient: { select: { id: true, patient_number: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } },
  provider: { select: NAME_SELECT },
} as const;

export const listPlans = (where: Prisma.TreatmentPlanWhereInput, skip: number, take: number) =>
  prisma.treatmentPlan.findMany({ where, orderBy: { created_at: 'desc' as const }, skip, take, include: PLAN_LIST_INCLUDE });

export const countPlans = (where: Prisma.TreatmentPlanWhereInput) => prisma.treatmentPlan.count({ where });

export const updatePlanFields = (tx: Tx, id: string, data: Prisma.TreatmentPlanUncheckedUpdateInput) => tx.treatmentPlan.update({ where: { id }, data });

// ---- phases -------------------------------------------------------------------------------------

export const maxPhaseNumberAndSort = (planId: string, tx?: Tx) =>
  (tx ?? prisma).treatmentPhase.aggregate({ where: { treatment_plan_id: planId, deleted_at: null }, _max: { phase_number: true, sort_order: true } });

export interface PhaseCreateData {
  treatment_plan_id: string;
  phase_number: number;
  name: string;
  description: string | null;
  sort_order: number;
}

export const createPhase = (data: PhaseCreateData) => prisma.treatmentPhase.create({ data });

/** 011 US6 (T058) — copies a phase into the amendment inside the caller's locked transaction. */
export const createPhaseTx = (tx: Tx, data: PhaseCreateData) => tx.treatmentPhase.create({ data });

export const updatePhaseFields = (tx: Tx, id: string, data: Prisma.TreatmentPhaseUncheckedUpdateInput) => tx.treatmentPhase.update({ where: { id }, data });

const PHASE_WITH_ITEMS_INCLUDE = {
  procedures: {
    where: { deleted_at: null },
    orderBy: { sort_order: 'asc' as const },
    include: { service: { select: { id: true, name: true } }, provider: { select: NAME_SELECT }, procedure: { select: { id: true, encounter_id: true, encounter: { select: { encounter_number: true } } } }, source: { select: { id: true, status: true } } },
  },
} as const;

export const findPhaseWithItems = (id: string) => prisma.treatmentPhase.findUniqueOrThrow({ where: { id }, include: PHASE_WITH_ITEMS_INCLUDE });

export const countOpenItemsInPhase = (phaseId: string, tx?: Tx) => (tx ?? prisma).plannedProcedure.count({ where: { treatment_phase_id: phaseId, deleted_at: null } });

export const findItemIdsInPhase = (phaseId: string, tx?: Tx) => (tx ?? prisma).plannedProcedure.findMany({ where: { treatment_phase_id: phaseId, deleted_at: null }, select: { id: true } });

export const softDeleteItems = (tx: Tx, ids: string[], when: Date) => tx.plannedProcedure.updateMany({ where: { id: { in: ids } }, data: { deleted_at: when } });

export const softDeletePhase = (tx: Tx, id: string, when: Date) => tx.treatmentPhase.update({ where: { id }, data: { deleted_at: when } });

// ---- planned procedures ---------------------------------------------------------------------------

export const maxItemSortOrder = (phaseId: string, tx?: Tx) => (tx ?? prisma).plannedProcedure.aggregate({ where: { treatment_phase_id: phaseId, deleted_at: null }, _max: { sort_order: true } });
export const findActivePhaseState = (tx: Tx, phaseId: string, planId: string) =>
  tx.treatmentPhase.findFirst({ where: { id: phaseId, treatment_plan_id: planId, deleted_at: null }, select: { id: true } });
export const findItemState = (tx: Tx, id: string) => tx.plannedProcedure.findFirst({
  where: { id, deleted_at: null, treatment_phase: { is: { deleted_at: null } } },
  select: { status: true },
});

export interface ItemCreateData {
  treatment_phase_id: string;
  service_id: string | null;
  provider_id: string | null;
  tooth_number: number | null;
  tooth_surfaces: string[];
  dental_kind: string | null;
  name: string;
  estimated_price: number;
  discount: number;
  final_price: number;
  notes: string | null;
  sort_order: number;
}

export const createItem = (tx: Tx, data: ItemCreateData) => tx.plannedProcedure.create({ data: data as Prisma.PlannedProcedureUncheckedCreateInput });

/** 011 US6 (T058) — copies an open item into the amendment, recording its origin (`source_planned_procedure_id`);
 * copies always start `planned` (no `scheduled_date`). */
export const createItemWithSource = (tx: Tx, data: ItemCreateData & { source_planned_procedure_id: string }) =>
  tx.plannedProcedure.create({ data: data as Prisma.PlannedProcedureUncheckedCreateInput });

export const updateItemFields = (tx: Tx, id: string, data: Prisma.PlannedProcedureUncheckedUpdateInput) => tx.plannedProcedure.update({ where: { id }, data });

export const softDeleteItem = (tx: Tx, id: string, when: Date) => tx.plannedProcedure.update({ where: { id }, data: { deleted_at: when } });

/** Spec research R8 — the plan's estimated total from persisted, non-deleted items, optionally
 * excluding one item (a pending removal/cancellation) or treating one as if already cancelled. */
export const estimatedTotalExcluding = async (tx: Tx, planId: string, excludeItemId?: string): Promise<number> => {
  const phases = await tx.treatmentPhase.findMany({ where: { treatment_plan_id: planId, deleted_at: null }, include: { procedures: { where: { deleted_at: null } } } });
  const items = phases.flatMap((p) => p.procedures).filter((i) => i.status !== 'cancelled' && i.id !== excludeItemId);
  return roundMoney(items.reduce((sum, i) => sum + Number(i.final_price), 0));
};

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

/** When manual plan completion links a visit procedure, preserve the global episode → plan lock order. */
export const withEncounterAndPlanLock = <T>(encounterId: string, planId: string, fn: (tx: Tx) => Promise<T>): Promise<T> =>
  prisma.$transaction(async (tx) => {
    await lockCareEpisodeForEncounter(tx, encounterId);
    await tx.$queryRaw`SELECT id FROM treatment_plans WHERE id = ${planId}::uuid FOR UPDATE`;
    return fn(tx);
  });

/** A plan explicitly created from a visit is a team write: lock its episode before creating the plan row. */
export const withEncounterLock = <T>(encounterId: string, fn: (tx: Tx) => Promise<T>): Promise<T> =>
  prisma.$transaction(async (tx) => {
    await lockCareEpisodeForEncounter(tx, encounterId);
    return fn(tx);
  });

export const lockPlanCorrectionState = async (tx: Tx, id: string) => {
  await tx.$queryRaw`SELECT id FROM treatment_plans WHERE id = ${id}::uuid FOR UPDATE`;
  return tx.treatmentPlan.findUniqueOrThrow({
    where: { id },
    select: { status: true, amendments: { select: { accepted_at: true } } },
  });
};

/**
 * Audit C4-25: the plan's status and version read again INSIDE the lock (`withPlanLock` holds the row), so a transition checked on a read made
 * before the lock cannot pass on a status another request has moved since (accept against cancel, two clicks, two tabs).
 */
export const lockedPlanState = (tx: Tx, id: string) => tx.treatmentPlan.findUniqueOrThrow({ where: { id }, select: { status: true, updated_at: true, total_discount: true } });

/** 011 US6 (T059) — locks and loads the amended original for closure, inside the acceptance's transaction. */
export const lockPlanForClose = async (tx: Tx, id: string) => {
  await tx.$queryRaw`SELECT id FROM treatment_plans WHERE id = ${id}::uuid FOR UPDATE`;
  return tx.treatmentPlan.findUnique({
    where: { id },
    include: { phases: { where: { deleted_at: null }, include: { procedures: { where: { deleted_at: null } } } } },
  });
};

export const setPlanClosedStatus = (tx: Tx, id: string, data: { status: 'completed' | 'cancelled'; completed_at?: Date | null; cancelled_at?: Date | null; cancel_reason?: string | null }) =>
  tx.treatmentPlan.update({ where: { id }, data });

export const setItemCancelled = (tx: Tx, id: string) => tx.plannedProcedure.update({ where: { id }, data: { status: 'cancelled' } });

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
