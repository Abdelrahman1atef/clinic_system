/**
 * 058 (MVP v1.58 §11): additional cost requests - reads and the compare-and-set transitions. Prisma for this table lives here
 * (constitution VI). The approval's own writes (planned item, agreement version) are in `additional-cost.effect.ts` through the
 * helpers below, inside the transaction that wins the transition.
 */
import { Prisma } from '@prisma/client';
import prisma from '../../config/db';
import type { AdditionalCostStatus } from './additional-cost.constants';

export type Tx = Prisma.TransactionClient;

const NAME = { select: { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } } as const;

const INCLUDE = {
  requester: NAME,
  consent_recorder: NAME,
  decider: NAME,
  withdrawer: NAME,
  service: { select: { id: true, name: true } },
  consent_document: { select: { id: true, file_name: true } },
  treatment_plan: {
    select: {
      id: true, plan_number: true, title: true, branch_id: true, provider_id: true, status: true,
      patient: { select: { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true, patient_number: true } },
    },
  },
} satisfies Prisma.AdditionalCostRequestInclude;

export type RequestRow = Prisma.AdditionalCostRequestGetPayload<{ include: typeof INCLUDE }>;

export const findById = (id: string, tx?: Tx): Promise<RequestRow | null> => (tx ?? prisma).additionalCostRequest.findUnique({ where: { id }, include: INCLUDE });

export const findByPlan = (treatment_plan_id: string): Promise<RequestRow[]> =>
  prisma.additionalCostRequest.findMany({ where: { treatment_plan_id }, include: INCLUDE, orderBy: { requested_at: 'desc' } });

export interface QueueFilters {
  branch_ids?: readonly string[];
  statuses: readonly AdditionalCostStatus[];
  /** A doctor's (a) grant: only the requests on their own plans. */
  provider_id?: string;
  /** One patient's requests (the visit's *Additional cost* picker). */
  patient_id?: string;
}

const queueWhere = (f: QueueFilters): Prisma.AdditionalCostRequestWhereInput => ({
  status: { in: [...f.statuses] },
  ...(f.branch_ids || f.provider_id || f.patient_id
    ? {
        treatment_plan: {
          ...(f.branch_ids ? { branch_id: { in: [...f.branch_ids] } } : {}),
          ...(f.provider_id ? { provider_id: f.provider_id } : {}),
          ...(f.patient_id ? { patient_id: f.patient_id } : {}),
        },
      }
    : {}),
});

export const findQueue = (f: QueueFilters, skip: number, take: number): Promise<RequestRow[]> =>
  prisma.additionalCostRequest.findMany({ where: queueWhere(f), include: INCLUDE, orderBy: { requested_at: 'asc' }, skip, take });

export const countQueue = (f: QueueFilters) => prisma.additionalCostRequest.count({ where: queueWhere(f) });

// ---- look-ups the service checks a request against ------------------------------------------------------------

export const findPlan = (id: string, organization_id: string) =>
  prisma.treatmentPlan.findFirst({
    where: { id, patient: { branch: { organization_id } } },
    select: { id: true, status: true, branch_id: true, provider_id: true, patient_id: true, pricing_mode: true },
  });

export const findEncounter = (id: string) => prisma.encounter.findUnique({ where: { id }, select: { id: true, patient_id: true, branch_id: true } });

export const findService = (id: string, branch_id: string) => prisma.service.findFirst({ where: { id, branch_id }, select: { id: true } });

/** A live document of this patient filed as a consent form (the signed paper behind a consent). */
export const findConsentDocument = (id: string, patient_id: string) =>
  prisma.document.findFirst({ where: { id, patient_id, category: 'consent_form', archived_at: null }, select: { id: true } });

export const findOrganizationCurrency = async (organization_id: string): Promise<string> =>
  (await prisma.organization.findUnique({ where: { id: organization_id }, select: { currency: true } }))?.currency ?? 'SAR';

export const findPatientOfPlan = (plan_id: string) => prisma.treatmentPlan.findUnique({ where: { id: plan_id }, select: { patient_id: true, branch_id: true } });

// ---- writes -----------------------------------------------------------------------------------------------------

export const create = (data: Prisma.AdditionalCostRequestUncheckedCreateInput, tx: Tx = prisma) => tx.additionalCostRequest.create({ data });

export const findEpisodeForEncounter = (encounter_id: string, organization_id: string) =>
  prisma.careEpisode.findFirst({ where: { encounter_id, organization_id }, select: { id: true } });

/**
 * Compare-and-set: the transition happens only when the request is still in one of `from` (a lost race, a double click or a repeated
 * decision finds `count` 0). Returns whether it won.
 */
export const transition = async (tx: Tx, id: string, from: readonly AdditionalCostStatus[], data: Prisma.AdditionalCostRequestUncheckedUpdateManyInput): Promise<boolean> =>
  (await tx.additionalCostRequest.updateMany({ where: { id, status: { in: [...from] } }, data })).count === 1;

/** Locks the plan row for the approval (the same lock the plan's own writes take), so two writers on one plan serialise. */
export const withPlanLock = <T>(plan_id: string, fn: (tx: Tx) => Promise<T>, episode_id?: string): Promise<T> =>
  prisma.$transaction(async (tx) => {
    if (episode_id) await tx.$queryRaw`SELECT id FROM care_episodes WHERE id = ${episode_id}::uuid FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM treatment_plans WHERE id = ${plan_id}::uuid FOR UPDATE`;
    return fn(tx);
  });

export const transaction = <T>(fn: (tx: Tx) => Promise<T>): Promise<T> => prisma.$transaction(fn);

// ---- the approval's writes (effect) -----------------------------------------------------------------------------

export const findPlanForEffect = (tx: Tx, plan_id: string) =>
  tx.treatmentPlan.findUniqueOrThrow({
    where: { id: plan_id },
    select: {
      id: true, status: true, pricing_mode: true, provider_id: true, patient_id: true, branch_id: true,
      phases: { where: { deleted_at: null }, orderBy: { sort_order: 'asc' }, select: { id: true, status: true, sort_order: true } },
    },
  });

export const findLiveAgreement = (tx: Tx, plan_id: string) =>
  tx.planAgreement.findFirst({ where: { treatment_plan_id: plan_id, superseded_at: null }, orderBy: { version: 'desc' } });

export interface NewAgreementVersion {
  treatment_plan_id: string;
  version: number;
  pricing_mode: 'per_session' | 'fixed_plan';
  agreed_total: string;
  currency: string;
  billing_schedule: 'full' | 'by_phase' | null;
  phase_amounts: { phase_id: string; amount: string }[] | null;
  vat_snapshot: Prisma.InputJsonValue;
  accepted_by: string;
  reason: string;
}

/** Writes agreement version n+1 and retires the live one (the live agreement is the latest version that is not superseded). */
export const supersedeWith = async (tx: Tx, previous_id: string, data: NewAgreementVersion) => {
  await tx.planAgreement.update({ where: { id: previous_id }, data: { superseded_at: new Date() } });
  return tx.planAgreement.create({
    data: { ...data, phase_amounts: data.phase_amounts ?? Prisma.DbNull },
  });
};

export const maxPhaseSort = (tx: Tx, plan_id: string) =>
  tx.treatmentPhase.aggregate({ where: { treatment_plan_id: plan_id }, _max: { phase_number: true, sort_order: true } });

export const createPhase = (tx: Tx, data: { treatment_plan_id: string; phase_number: number; name: string; sort_order: number }) =>
  tx.treatmentPhase.create({ data: { ...data, description: null } });

export const maxItemSort = (tx: Tx, phase_id: string) => tx.plannedProcedure.aggregate({ where: { treatment_phase_id: phase_id }, _max: { sort_order: true } });

export interface NewPlannedItem {
  treatment_phase_id: string;
  service_id: string | null;
  provider_id: string | null;
  tooth_number: number | null;
  dental_kind: Prisma.PlannedProcedureUncheckedCreateInput['dental_kind'];
  name: string;
  amount: string;
  sort_order: number;
  additional_cost_request_id: string;
  /** Emergency work recorded before the approval: the item stands for it, already completed. */
  procedure_id: string | null;
  completed_date: Date | null;
}

export const createPlannedItem = (tx: Tx, d: NewPlannedItem) =>
  tx.plannedProcedure.create({
    data: {
      treatment_phase_id: d.treatment_phase_id,
      service_id: d.service_id,
      provider_id: d.provider_id,
      tooth_number: d.tooth_number,
      tooth_surfaces: [],
      dental_kind: d.dental_kind,
      name: d.name,
      estimated_price: d.amount,
      discount: 0,
      final_price: d.amount,
      status: d.procedure_id ? 'completed' : 'planned',
      procedure_id: d.procedure_id,
      completed_date: d.completed_date,
      sort_order: d.sort_order,
      additional_cost_request_id: d.additional_cost_request_id,
    },
  });

export const findServiceDetail = (tx: Tx, id: string) => tx.service.findUnique({ where: { id }, select: { id: true, name: true, dental_kind: true } });

/** The (one) live procedure recorded for a request before it was approved. */
export const findLinkedProcedure = (tx: Tx, request_id: string) =>
  tx.procedure.findFirst({ where: { additional_cost_request_id: request_id, status: { not: 'cancelled' } }, orderBy: { created_at: 'asc' } });

/** Makes the emergency procedure the work of the new planned item, billed at the approved amount (quantity is 1 by the link's rule). */
export const linkProcedureToItem = (tx: Tx, procedure_id: string, data: { planned_procedure_id: string; treatment_plan_id: string; unit_price: string }) =>
  tx.procedure.update({ where: { id: procedure_id }, data: { planned_procedure_id: data.planned_procedure_id, treatment_plan_id: data.treatment_plan_id, unit_price: data.unit_price, discount: 0, total_price: data.unit_price } });

// ---- linking a procedure to a request (the encounter module asks through additional-cost.link.ts) -----------------

export const findForLink = (id: string) =>
  prisma.additionalCostRequest.findUnique({
    where: { id },
    select: { id: true, status: true, treatment_plan: { select: { patient_id: true, branch_id: true } }, procedures: { where: { status: { not: 'cancelled' } }, select: { id: true } } },
  });
