import { agreementOf, buildAgreement, type AgreementInput } from './treatment-plan.agreement';
import { createAgreement } from './treatment-plan.agreement.repository';
import { linkVisitToPlan, sessionsOfPlan } from './treatment-plan.sessions';
import type { Prisma } from '@prisma/client';
import { AppError, badRequest, forbidden, notFound, validationError } from '../../shared/errors';
import { pick } from '../../shared/validation';
import { assertCurrent, expectedVersion, staleWrite, isCurrent, requiredVersion } from '../../shared/version';
import { money, roundMoney } from '../../shared/money';
import { surfacesFor, dedupeSurfaces } from '../../shared/teeth';
import * as repo from './treatment-plan.repository';
import * as auditService from '../audit/audit.service';
import * as permissionService from '../permission/permission.service';
import * as documentService from '../document/document.service';
import { invalidatePatient } from '../patient/patient.service';
import { runGuardProcedureChange } from '../../shared/clinical-hooks';
import { assertEncounterProviderResponsible } from '../care-episode/care-episode.policy';
import type { PlannedToothItem } from '../../shared/planned-work';
import type {
  BeforeProcedureSaveContext, EncounterCancelledContext, GuardProcedureChangeContext, ProcedureDerivations, ProcedureSavedContext,
} from '../../shared/clinical-hooks';
import {
  assertDiscountBound, assertItemTransition, assertPlanTransition, editPolicy, isClosedPlan, refusalFor,
  FIELD_GROUPS, ITEM_FIELDS, PHASE_FIELDS, PLAN_CREATE_FIELDS, PLAN_UPDATE_FIELDS,
  OPEN_ITEM_STATUSES, LINKABLE_PLAN_STATUSES,
  type EditGroup, type EditOp, type ItemStatus, type PlanStatus,
} from './treatment-plan.constants';

export interface Actor {
  id: string;
  organization_id: string;
  branch_id: string;
}

type PlanDetailRow = NonNullable<Awaited<ReturnType<typeof repo.findPlan>>>;
type PhaseRow = PlanDetailRow['phases'][number];
type ItemRow = PhaseRow['procedures'][number];

const toNumber = (value: Prisma.Decimal | number | string): number => Number(value);

// ---- serialization --------------------------------------------------------------------------------

const serializeItem = (item: ItemRow) => ({
  id: item.id,
  treatment_phase_id: item.treatment_phase_id,
  service: item.service,
  provider: item.provider,
  tooth_number: item.tooth_number,
  tooth_surfaces: item.tooth_surfaces,
  dental_kind: item.dental_kind,
  name: item.name,
  estimated_price: money(toNumber(item.estimated_price)),
  discount: money(toNumber(item.discount)),
  final_price: money(toNumber(item.final_price)),
  status: item.status,
  scheduled_date: item.scheduled_date,
  completed_date: item.completed_date,
  procedure: item.procedure,
  source_planned_procedure_id: item.source_planned_procedure_id,
  notes: item.notes,
  sort_order: item.sort_order,
});

const serializePhase = (phase: PhaseRow) => ({
  id: phase.id,
  treatment_plan_id: phase.treatment_plan_id,
  phase_number: phase.phase_number,
  name: phase.name,
  description: phase.description,
  status: phase.status,
  sort_order: phase.sort_order,
  procedures: phase.procedures.map(serializeItem),
});

/** Spec research R10 — open copies (of an amendment) whose source item is completed on the original. */
const supersededItems = (plan: PlanDetailRow) => {
  const items = plan.phases.flatMap((ph) => ph.procedures);
  return items.filter((i) => i.source_planned_procedure_id && i.source?.status === 'completed').map((i) => i.id);
};

/** Spec data-model.md — the accepted amendment of this plan, if any (there is at most one, since a
 * pending amendment blocks a further `amend`). */
const amendedByOf = (plan: PlanDetailRow) => plan.amendments.find((a) => a.accepted_at != null) ?? null;

export const serializeDetail = (plan: PlanDetailRow) => {
  const superseded = supersededItems(plan);
  return {
    id: plan.id,
    branch_id: plan.branch_id,
    plan_number: plan.plan_number,
    title: plan.title,
    description: plan.description,
    status: plan.status,
    notes: plan.notes,
    patient: plan.patient,
    provider: plan.provider,
    encounter: plan.encounter,
    total_estimated: money(toNumber(plan.total_estimated)),
    total_discount: money(toNumber(plan.total_discount)),
    total_final: money(toNumber(plan.total_final)),
    presented_at: plan.presented_at,
    accepted_at: plan.accepted_at,
    acknowledgment_method: plan.acknowledgment_method,
    acknowledgment_note: plan.acknowledgment_note,
    acknowledgment_document_id: plan.acknowledgment_document_id,
    completed_at: plan.completed_at,
    cancelled_at: plan.cancelled_at,
    cancel_reason: plan.cancel_reason,
    // 056 (MVP v1.56 §11): the doctor's estimate of the plan's visits and the latest reason for changing it.
    pricing_mode: plan.pricing_mode,
    expected_session_count: plan.expected_session_count,
    session_count_reason: plan.session_count_reason,
    session_count_changed_at: plan.session_count_changed_at,
    amends: plan.amends,
    amended_by: amendedByOf(plan),
    superseded_items: superseded,
    phases: plan.phases.map(serializePhase),
    created_at: plan.created_at,
    updated_at: plan.updated_at,
  };
};

const planSummaryOf = (plan: { id: string; status: PlanStatus; total_estimated: Prisma.Decimal | number | string; total_discount: Prisma.Decimal | number | string; total_final: Prisma.Decimal | number | string }) => ({
  id: plan.id,
  status: plan.status,
  total_estimated: money(toNumber(plan.total_estimated)),
  total_discount: money(toNumber(plan.total_discount)),
  total_final: money(toNumber(plan.total_final)),
});

/** Spec §11 patient list (T038) — one entry per plan, patient/provider + progress counts. */
const serializeSummary = (plan: PlanDetailRow) => {
  const allItems = plan.phases.flatMap((ph) => ph.procedures);
  const nonCancelled = allItems.filter((i) => i.status !== 'cancelled');
  const completed = nonCancelled.filter((i) => i.status === 'completed').length;
  return {
    ...planSummaryOf(plan),
    plan_number: plan.plan_number,
    title: plan.title,
    patient: plan.patient,
    provider: plan.provider,
    progress: { completed, total: nonCancelled.length },
    created_at: plan.created_at,
    presented_at: plan.presented_at,
    accepted_at: plan.accepted_at,
    completed_at: plan.completed_at,
    cancelled_at: plan.cancelled_at,
    amends_plan_id: plan.amends_plan_id,
    encounter_id: plan.encounter_id,
  };
};

/** Spec §11 US4 ordering (T038/T045): in_progress, accepted, presented, draft, then completed, cancelled. */
const PATIENT_LIST_STATUS_ORDER: Record<PlanStatus, number> = {
  in_progress: 0, accepted: 1, presented: 2, draft: 3, completed: 4, cancelled: 5,
};

// ---- guards -----------------------------------------------------------------------------------------

const loadPlan = async (id: string, organization_id: string): Promise<PlanDetailRow> => {
  const plan = await repo.findPlan(id, organization_id);
  if (!plan) throw notFound('errors.treatment_plan_not_found');
  return plan;
};

const loadPhase = async (id: string, organization_id: string) => {
  const phase = await repo.findPhase(id, organization_id);
  if (!phase) throw notFound('errors.treatment_phase_not_found');
  return phase;
};

const loadItem = async (id: string, organization_id: string) => {
  const item = await repo.findItem(id, organization_id);
  if (!item) throw notFound('errors.planned_procedure_not_found');
  return item;
};

/** Resolves the provider for a plan/item — spec research R15. */
const resolveProvider = async (
  bodyProviderId: string | undefined | null,
  actor: Actor,
  field = 'provider_id',
): Promise<string> => {
  if (bodyProviderId) {
    const target = await repo.findProvider(bodyProviderId, actor.organization_id);
    if (!target || !target.is_provider) throw validationError([{ field, key: 'errors.providers_only' }]);
    return bodyProviderId;
  }
  const actorUser = await repo.findProvider(actor.id, actor.organization_id);
  if (!actorUser?.is_provider) throw validationError([{ field, key: 'validation.required' }]);
  return actor.id;
};

/** Checks the touched field groups against `editPolicy` — first disallowed group refuses (research R6). */
const assertGroupsAllowed = async (
  status: PlanStatus,
  actor: Actor,
  op: EditOp,
  groups: readonly EditGroup[],
): Promise<void> => {
  const approver = await permissionService.isApprover(actor.id);
  const allowed = editPolicy(status, approver, op);
  for (const group of groups) {
    if (!allowed.has(group)) throw refusalFor(group, status, approver, op);
  }
};

const groupsForFields = (fields: Record<string, unknown>, mapOverride: Record<string, EditGroup> = {}): EditGroup[] => {
  const groups = new Set<EditGroup>();
  for (const key of Object.keys(fields)) {
    const group = mapOverride[key] ?? FIELD_GROUPS[key];
    if (group) groups.add(group);
  }
  return [...groups];
};

// ---- plans --------------------------------------------------------------------------------------

export const createPlan = async (body: Record<string, unknown>, actor: Actor) => {
  const data = pick(body, PLAN_CREATE_FIELDS) as Record<string, unknown>;
  const patient = await repo.findPatient(data.patient_id as string, actor.organization_id);
  if (!patient) throw notFound('errors.patient_not_found');
  if (patient.status !== 'active') throw new AppError(409, 'errors.patient_inactive');

  const provider_id = await resolveProvider(data.provider_id as string | undefined, actor);

  let encounter_id: string | null = null;
  if (data.encounter_id) {
    const encounter = await repo.findEncounter(data.encounter_id as string, actor.organization_id);
    if (!encounter) throw notFound('errors.encounter_not_found');
    if (encounter.patient_id !== patient.id) {
      throw new AppError(400, 'errors.encounter_patient_mismatch');
    }
    encounter_id = encounter.id;
  }

  const total_discount = data.total_discount !== undefined ? roundMoney(Number(data.total_discount)) : 0;
  if (total_discount > 0) {
    // A brand-new plan has no items yet, so any positive discount exceeds the (zero) total.
    throw new AppError(409, 'errors.plan_discount_exceeds_total');
  }

  const plan_number = await repo.nextPlanNumber(actor.organization_id);
  const createData = {
    branch_id: actor.branch_id,
    patient_id: patient.id,
    provider_id,
    encounter_id,
    plan_number,
    title: data.title as string,
    description: (data.description as string | undefined) ?? null,
    notes: (data.notes as string | undefined) ?? null,
    total_discount,
  };
  const created = encounter_id
    ? await repo.withEncounterLock(encounter_id, async (tx) => {
        await assertEncounterProviderResponsible(encounter_id, actor, tx);
        return repo.createPlan(createData, tx);
      })
    : await repo.createPlan(createData);

  await invalidatePatient(patient.id, actor.branch_id);
  return serializeDetail(await loadPlan(created.id, actor.organization_id));
};

export const getPlan = async (id: string, actor: Actor) => {
  const plan = serializeDetail(await loadPlan(id, actor.organization_id));
  // 056: the plan's sessions are computed from its linked visits and appointments (nothing stored).
  const { sessions, sessions_total, sessions_done, sessions_booked } = await sessionsOfPlan(id, actor.organization_id);
  // 057: the live pricing agreement (`null` for a plan accepted before v1.57 - it reads as per session).
  return { ...plan, sessions, sessions_total, sessions_done, sessions_booked, agreement: await agreementOf(id) };
};

export interface ListQuery {
  status?: string;
  patient_id?: string;
  provider_id?: string;
  from?: string;
  to?: string;
  skip?: number;
  take?: number;
}

export const listPlans = async (q: ListQuery, actor: Actor) => {
  // 047 (MVP v1.45 §6 rule 35): the active branch's plans; one patient's plans from every branch (the patient file).
  const where: Prisma.TreatmentPlanWhereInput = q.patient_id ? { branch: { organization_id: actor.organization_id } } : { branch_id: actor.branch_id };
  if (q.status) where.status = { in: q.status.split(',').map((s) => s.trim()) as PlanStatus[] };
  if (q.patient_id) where.patient_id = q.patient_id;
  if (q.provider_id) where.provider_id = q.provider_id;
  if (q.from || q.to) {
    where.created_at = {
      ...(q.from ? { gte: new Date(`${q.from}T00:00:00.000Z`) } : {}),
      ...(q.to ? { lte: new Date(`${q.to}T23:59:59.999Z`) } : {}),
    };
  }
  const skip = q.skip ?? 0;
  const take = q.take ?? 20;
  const [rows, total] = await Promise.all([repo.listPlans(where, skip, take), repo.countPlans(where)]);
  const items = rows.map((r) => ({ ...planSummaryOf(r), plan_number: r.plan_number, title: r.title, patient: r.patient, provider: r.provider, created_at: r.created_at, encounter_id: r.encounter_id }));
  return { items, total, skip, take };
};

/** `GET /patients/:patientId/treatment-plans` (T038): default list ordered per US4, or `linkable=true`
 * (accepted/in_progress plans with >=1 open item) for the encounter procedure picker (T040). */
export const listPlansForPatient = async (patientId: string, actor: Actor, opts: { linkable?: boolean } = {}) => {
  const patient = await repo.findPatient(patientId, actor.organization_id);
  if (!patient) throw notFound('errors.patient_not_found');

  const plans = (await repo.findPlansForPatient(patientId, actor.organization_id)) as unknown as PlanDetailRow[];

  if (opts.linkable) {
    const items = plans
      .filter((p) => (LINKABLE_PLAN_STATUSES as readonly string[]).includes(p.status))
      .map((p) => ({
        ...serializeSummary(p),
        open_items: p.phases
          .flatMap((ph) => ph.procedures)
          .filter((i) => (OPEN_ITEM_STATUSES as readonly string[]).includes(i.status))
          .map(serializeItem),
      }))
      .filter((p) => p.open_items.length > 0);
    return { items };
  }

  const sorted = [...plans].sort((a, b) => {
    const byStatus = PATIENT_LIST_STATUS_ORDER[a.status as PlanStatus] - PATIENT_LIST_STATUS_ORDER[b.status as PlanStatus];
    if (byStatus !== 0) return byStatus;
    return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
  });
  return { items: sorted.map(serializeSummary) };
};

export const updatePlan = async (id: string, body: Record<string, unknown>, actor: Actor) => {
  const existing = await loadPlan(id, actor.organization_id);
  // Audit CLN-04: an edit made on a plan another tab has since changed is refused (409) - checked here and again inside the lock.
  const expected = requiredVersion(body);
  assertCurrent(existing.updated_at, expected);
  const data = pick(body, PLAN_UPDATE_FIELDS) as Record<string, unknown>;

  const groups = groupsForFields(data);
  await assertGroupsAllowed(existing.status as PlanStatus, actor, 'update', groups);

  let provider_id: string | undefined;
  if (data.provider_id !== undefined) {
    provider_id = await resolveProvider(data.provider_id as string, actor);
  }

  await repo.withPlanLock(id, async (tx) => {
    if (!isCurrent((await repo.lockedPlanState(tx, id)).updated_at, expected)) throw staleWrite();
    const update: Prisma.TreatmentPlanUncheckedUpdateInput = {
      ...(data.title !== undefined ? { title: data.title as string } : {}),
      ...(data.description !== undefined ? { description: data.description as string | null } : {}),
      ...(data.notes !== undefined ? { notes: data.notes as string | null } : {}),
      ...(provider_id !== undefined ? { provider_id } : {}),
    };
    if (Object.keys(update).length) await tx.treatmentPlan.update({ where: { id }, data: update });

    if (data.total_discount !== undefined) {
      const newDiscount = roundMoney(Number(data.total_discount));
      const totalEstimated = toNumber(existing.total_estimated);
      const clamp = existing.status === 'accepted' || existing.status === 'in_progress';
      // 013 B011-2: the plan form edits this field — attach the refusal to it (same status and message).
      if (!clamp && newDiscount > totalEstimated) {
        throw new AppError(409, 'errors.plan_discount_exceeds_total', [{ field: 'total_discount', key: 'errors.plan_discount_exceeds_total' }]);
      }
      await tx.treatmentPlan.update({ where: { id }, data: { total_discount: clamp ? Math.min(newDiscount, totalEstimated) : newDiscount } });
    }
    await repo.recompute(tx, id, { clampDiscount: true });
  });

  await invalidatePatient(existing.patient_id, existing.branch_id);
  return serializeDetail(await loadPlan(id, actor.organization_id));
};

// ---- lifecycle (US2, T030) ------------------------------------------------------------------------

export const presentPlan = async (id: string, actor: Actor) => {
  const plan = await loadPlan(id, actor.organization_id);
  const status = plan.status as PlanStatus;
  assertPlanTransition(status, 'presented');

  const nonCancelled = plan.phases.flatMap((p) => p.procedures).filter((i) => i.status !== 'cancelled');
  if (nonCancelled.length === 0) throw new AppError(409, 'errors.plan_empty');

  await repo.withPlanLock(id, async (tx) => {
    assertPlanTransition((await repo.lockedPlanState(tx, id)).status as PlanStatus, 'presented');
    await repo.updatePlanFields(tx, id, { status: 'presented', presented_at: new Date() });
  });

  await invalidatePatient(plan.patient_id, plan.branch_id);
  return serializeDetail(await loadPlan(id, actor.organization_id));
};

interface ClosureResult {
  originalId: string;
  cancelledItemIds: string[];
  discountClamped: boolean;
  outcome: 'completed' | 'cancelled';
}

/**
 * Spec §21 TP edge case 2 / research R10 — when this plan amends another, accepting it closes the
 * amended original in the same transaction: an original still presented/accepted/in_progress is
 * cancelled (no completed items) or completed (>=1 completed item), its open items cancelled first.
 * An original already completed/cancelled (closed by something else while the amendment was pending,
 * US6-8) is left untouched. Audit entries are written by the caller once the transaction commits.
 */
const closeAmendedOriginal = async (tx: Prisma.TransactionClient, plan: PlanDetailRow): Promise<ClosureResult | null> => {
  if (!plan.amends_plan_id) return null;
  const original = await repo.lockPlanForClose(tx, plan.amends_plan_id);
  if (!original) return null;
  const origStatus = original.status as PlanStatus;
  if (!(['presented', 'accepted', 'in_progress'] as PlanStatus[]).includes(origStatus)) return null;

  const items = original.phases.flatMap((p) => p.procedures);
  const openItems = items.filter((i) => (OPEN_ITEM_STATUSES as readonly string[]).includes(i.status as ItemStatus));
  for (const item of openItems) {
    assertItemTransition(item.status as ItemStatus, 'cancelled');
    await repo.setItemCancelled(tx, item.id);
  }

  const { discountClamped } = await repo.recompute(tx, original.id, { clampDiscount: true });

  const hasCompleted = items.some((i) => i.status === 'completed');
  const now = new Date();
  if (hasCompleted) {
    await repo.setPlanClosedStatus(tx, original.id, { status: 'completed', completed_at: now });
  } else {
    await repo.setPlanClosedStatus(tx, original.id, { status: 'cancelled', cancelled_at: now, cancel_reason: null });
  }

  return { originalId: original.id, cancelledItemIds: openItems.map((i) => i.id), discountClamped, outcome: hasCompleted ? 'completed' : 'cancelled' };
};

export const acceptPlan = async (id: string, body: Record<string, unknown>, actor: Actor) => {
  const plan = await loadPlan(id, actor.organization_id);
  const status = plan.status as PlanStatus;
  assertPlanTransition(status, 'accepted');

  const data = pick(body, ['acknowledgment_method', 'acknowledgment_note', 'acknowledgment_document_id']) as Record<string, unknown>;

  // R15 — a filed signed form: signed only; visible to the caller, same patient, consent form, not archived.
  let acknowledgmentDocumentId: string | null = null;
  if (data.acknowledgment_document_id) {
    const invalid = () =>
      new AppError(422, 'errors.acknowledgment_document_invalid', [
        { field: 'acknowledgment_document_id', key: 'errors.acknowledgment_document_invalid' },
      ]);
    if (data.acknowledgment_method !== 'signed') throw invalid();
    const viewer = await documentService.viewerOf({ id: actor.id, organization_id: actor.organization_id, branch_id: actor.branch_id, email: '', roles: [] });
    const doc = await documentService.findVisible(data.acknowledgment_document_id as string, viewer);
    if (!doc || doc.patient_id !== plan.patient_id || doc.category !== 'consent_form' || doc.archived_at) throw invalid();
    acknowledgmentDocumentId = doc.id;
  }

  // 057 (MVP v1.57 §11): the pricing choice is validated before anything is written and recorded in the acceptance's own lock - an
  // invalid agreement refuses the whole acceptance. Nothing chosen = per session, as before.
  const agreement = await buildAgreement(plan, pick(body, ['pricing_mode', 'agreed_total', 'billing_schedule', 'phase_amounts']) as AgreementInput, actor);

  let closure: ClosureResult | null = null;
  await repo.withPlanLock(id, async (tx) => {
    // Audit C4-25: the status is checked again under the lock - an accept and a cancel at once cannot both pass.
    const locked = await repo.lockedPlanState(tx, id);
    assertCurrent(locked.updated_at, plan.updated_at);
    assertPlanTransition(locked.status as PlanStatus, 'accepted');
    await repo.updatePlanFields(tx, id, {
      status: 'accepted',
      accepted_at: new Date(),
      acknowledgment_method: data.acknowledgment_method as never,
      acknowledgment_note: (data.acknowledgment_note as string | undefined) ?? null,
      acknowledgment_document_id: acknowledgmentDocumentId,
    });
    await createAgreement(tx, agreement);
    if (plan.amends_plan_id) closure = await closeAmendedOriginal(tx, plan);
  });

  if (closure) {
    const c: ClosureResult = closure;
    for (const itemId of c.cancelledItemIds) {
      await auditService.record({
        organization_id: actor.organization_id,
        branch_id: actor.branch_id,
        user_id: actor.id,
        action: 'update',
        entity_type: 'planned_procedure',
        entity_id: itemId,
        description: `amend-close:${id}`,
        changes: { status: { before: 'open', after: 'cancelled' } },
        ip_address: null,
        user_agent: null,
      });
    }
    if (c.discountClamped) {
      await auditService.record({
        organization_id: actor.organization_id,
        branch_id: actor.branch_id,
        user_id: actor.id,
        action: 'update',
        entity_type: 'treatment_plan',
        entity_id: c.originalId,
        description: 'discount-clamped',
        changes: null,
        ip_address: null,
        user_agent: null,
      });
    }
    await auditService.record({
      organization_id: actor.organization_id,
      branch_id: actor.branch_id,
      user_id: actor.id,
      action: 'update',
      entity_type: 'treatment_plan',
      entity_id: c.originalId,
      description: `amend-${c.outcome}:${id}`,
      changes: { status: { before: 'open', after: c.outcome } },
      ip_address: null,
      user_agent: null,
    });
  }

  await invalidatePatient(plan.patient_id, plan.branch_id);
  const detail = serializeDetail(await loadPlan(id, actor.organization_id));
  return detail.superseded_items.length > 0 ? { ...detail, warnings: ['amendment_items_completed_on_original'] } : detail;
};

// ---- amendment (US6, T058) -------------------------------------------------------------------------

const PENDING_AMEND_SOURCE_STATUSES: readonly PlanStatus[] = ['presented', 'accepted', 'in_progress'];

export const amendPlan = async (id: string, actor: Actor) => {
  const plan = await loadPlan(id, actor.organization_id);
  const status = plan.status as PlanStatus;
  if (!PENDING_AMEND_SOURCE_STATUSES.includes(status)) {
    throw new AppError(409, 'errors.invalid_plan_transition', undefined, { from: status, to: 'draft' });
  }

  const pending = plan.amendments.find((a) => a.status !== 'cancelled' && a.accepted_at == null);
  if (pending) throw new AppError(409, 'errors.plan_amendment_pending', undefined, { amendment_id: pending.id });

  if (plan.patient.status !== 'active') throw new AppError(409, 'errors.patient_inactive');

  const plan_number = await repo.nextPlanNumber(actor.organization_id);

  let newPlanId = '';
  await repo.withPlanLock(id, async (tx) => {
    const lockedStatus = (await repo.lockedPlanState(tx, id)).status as PlanStatus;
    if (!PENDING_AMEND_SOURCE_STATUSES.includes(lockedStatus)) throw new AppError(409, 'errors.invalid_plan_transition', undefined, { from: lockedStatus, to: 'draft' });
    const created = await repo.createPlanTx(tx, {
      branch_id: plan.branch_id,
      patient_id: plan.patient.id,
      provider_id: plan.provider.id,
      encounter_id: plan.encounter?.id ?? null,
      plan_number,
      title: plan.title,
      description: plan.description,
      notes: plan.notes,
      total_discount: toNumber(plan.total_discount),
      amends_plan_id: plan.id,
    });
    newPlanId = created.id;

    for (const phase of plan.phases) {
      const newPhase = await repo.createPhaseTx(tx, {
        treatment_plan_id: newPlanId,
        phase_number: phase.phase_number,
        name: phase.name,
        description: phase.description,
        sort_order: phase.sort_order,
      });
      const openItems = phase.procedures.filter((it) => (OPEN_ITEM_STATUSES as readonly string[]).includes(it.status as ItemStatus));
      for (const item of openItems) {
        await repo.createItemWithSource(tx, {
          treatment_phase_id: newPhase.id,
          service_id: item.service_id,
          provider_id: item.provider_id,
          tooth_number: item.tooth_number,
          tooth_surfaces: item.tooth_surfaces,
          dental_kind: item.dental_kind,
          name: item.name,
          estimated_price: toNumber(item.estimated_price),
          discount: toNumber(item.discount),
          final_price: toNumber(item.final_price),
          notes: item.notes,
          sort_order: item.sort_order,
          source_planned_procedure_id: item.id,
        });
      }
    }
    await repo.recompute(tx, newPlanId, {});
  });

  await invalidatePatient(plan.patient.id, plan.branch_id);
  return serializeDetail(await loadPlan(newPlanId, actor.organization_id));
};

export const cancelPlan = async (id: string, body: Record<string, unknown>, actor: Actor) => {
  const plan = await loadPlan(id, actor.organization_id);
  const status = plan.status as PlanStatus;
  assertPlanTransition(status, 'cancelled');

  const data = pick(body, ['reason']) as Record<string, unknown>;
  const reason = data.reason as string;

  const openItems = plan.phases.flatMap((p) => p.procedures).filter((i) => (OPEN_ITEM_STATUSES as readonly string[]).includes(i.status));

  let discountClamped = false;
  await repo.withPlanLock(id, async (tx) => {
    const locked = await repo.lockedPlanState(tx, id);
    assertCurrent(locked.updated_at, plan.updated_at);
    assertPlanTransition(locked.status as PlanStatus, 'cancelled');
    await repo.updatePlanFields(tx, id, { status: 'cancelled', cancelled_at: new Date(), cancel_reason: reason });
    for (const item of openItems) {
      assertItemTransition(item.status as ItemStatus, 'cancelled');
      await repo.updateItemFields(tx, item.id, { status: 'cancelled' });
    }
    const result = await repo.recompute(tx, id, { clampDiscount: true });
    discountClamped = result.discountClamped;
  });

  if (discountClamped) {
    await auditService.record({
      organization_id: actor.organization_id,
      branch_id: actor.branch_id,
      user_id: actor.id,
      action: 'update',
      entity_type: 'treatment_plan',
      entity_id: id,
      description: 'discount-clamped',
      changes: null,
      ip_address: null,
      user_agent: null,
    });
  }

  for (const item of openItems) {
    await auditService.record({
      organization_id: actor.organization_id,
      branch_id: actor.branch_id,
      user_id: actor.id,
      action: 'update',
      entity_type: 'planned_procedure',
      entity_id: item.id,
      description: `plan-cancel:${id}`,
      changes: { status: { before: item.status, after: 'cancelled' } },
      ip_address: null,
      user_agent: null,
    });
  }

  await invalidatePatient(plan.patient_id, plan.branch_id);
  return serializeDetail(await loadPlan(id, actor.organization_id));
};

// ---- phases -------------------------------------------------------------------------------------

export const addPhase = async (planId: string, body: Record<string, unknown>, actor: Actor) => {
  const plan = await loadPlan(planId, actor.organization_id);
  await assertGroupsAllowed(plan.status as PlanStatus, actor, 'create', ['content']);
  const data = pick(body, PHASE_FIELDS) as Record<string, unknown>;
  let created: Awaited<ReturnType<typeof repo.createPhaseTx>> | undefined;
  await repo.withPlanLock(planId, async (tx) => {
    const lockedPlan = await repo.lockedPlanState(tx, planId);
    await assertGroupsAllowed(lockedPlan.status as PlanStatus, actor, 'create', ['content']);
    const maxNumber = await repo.maxPhaseNumberAndSort(planId, tx);
    created = await repo.createPhaseTx(tx, {
      treatment_plan_id: planId,
      phase_number: (maxNumber._max.phase_number ?? 0) + 1,
      name: data.name as string,
      description: (data.description as string | undefined) ?? null,
      sort_order: (data.sort_order as number | undefined) ?? (maxNumber._max.sort_order ?? 0) + 1,
    });
  });
  await invalidatePatient(plan.patient_id, plan.branch_id);
  return serializePhase({ ...created!, procedures: [] } as unknown as PhaseRow);
};

export const updatePhase = async (id: string, body: Record<string, unknown>, actor: Actor) => {
  const phase = await loadPhase(id, actor.organization_id);
  const plan = phase.treatment_plan;
  await assertGroupsAllowed(plan.status as PlanStatus, actor, 'update', ['content']);
  const data = pick(body, PHASE_FIELDS) as Record<string, unknown>;

  await repo.withPlanLock(plan.id, async (tx) => {
    const lockedPlan = await repo.lockedPlanState(tx, plan.id);
    await assertGroupsAllowed(lockedPlan.status as PlanStatus, actor, 'update', ['content']);
    if (!(await repo.findActivePhaseState(tx, id, plan.id))) throw notFound('errors.treatment_phase_not_found');
    await repo.updatePhaseFields(tx, id, {
      ...(data.name !== undefined ? { name: data.name as string } : {}),
      ...(data.description !== undefined ? { description: data.description as string | null } : {}),
      ...(data.sort_order !== undefined ? { sort_order: data.sort_order as number } : {}),
    });
  });
  await invalidatePatient(plan.patient_id, plan.branch_id);
  const full = await repo.findPhaseWithItems(id);
  return serializePhase(full as unknown as PhaseRow);
};

export const removePhase = async (id: string, actor: Actor) => {
  const phase = await loadPhase(id, actor.organization_id);
  const plan = phase.treatment_plan;
  let items: { id: string }[] = [];
  await repo.withPlanLock(plan.id, async (tx) => {
    const status = (await repo.lockedPlanState(tx, plan.id)).status as PlanStatus;
    if (!(await repo.findActivePhaseState(tx, id, plan.id))) throw notFound('errors.treatment_phase_not_found');
    const approver = await permissionService.isApprover(actor.id);
    if (status === 'completed' || status === 'cancelled') throw new AppError(409, 'errors.plan_not_editable', undefined, { status });
    if (status !== 'draft') {
      if (!approver) throw forbidden('errors.plan_change_needs_approval');
      if (await repo.countOpenItemsInPhase(id, tx)) throw new AppError(409, 'errors.phase_not_empty');
    }
    items = await repo.findItemIdsInPhase(id, tx);
    const now = new Date();
    if (items.length) {
      await repo.softDeleteItems(tx, items.map((i) => i.id), now);
    }
    await repo.softDeletePhase(tx, id, now);
    await repo.recompute(tx, plan.id, { clampDiscount: true });
  });

  for (const item of items) {
    await auditService.record({
      organization_id: actor.organization_id,
      branch_id: actor.branch_id,
      user_id: actor.id,
      action: 'delete',
      entity_type: 'planned_procedure',
      entity_id: item.id,
      description: `phase-remove:${id}`,
      changes: null,
      ip_address: null,
      user_agent: null,
    });
  }

  await invalidatePatient(plan.patient_id, plan.branch_id);
  return { id };
};

// ---- planned procedures ---------------------------------------------------------------------------

const computeFinal = (estimated: number, discount: number): number => {
  if (discount > estimated) throw badRequest('errors.discount_exceeds_price');
  return roundMoney(estimated - discount);
};

export const addItem = async (phaseId: string, body: Record<string, unknown>, actor: Actor) => {
  const phase = await loadPhase(phaseId, actor.organization_id);
  const plan = phase.treatment_plan;
  const status = plan.status as PlanStatus;
  await assertGroupsAllowed(status, actor, 'create', ['content']);

  const data = pick(body, ITEM_FIELDS) as Record<string, unknown>;
  let name = data.name as string | undefined;
  let estimated = data.estimated_price !== undefined ? Number(data.estimated_price) : undefined;
  let dental_kind = (data.dental_kind as string | undefined) ?? null;
  let service_id: string | null = null;

  if (data.service_id) {
    const service = await repo.findService(data.service_id as string, plan.branch_id);
    if (!service) throw validationError([{ field: 'service_id', key: 'errors.service_not_found' }]);
    service_id = service.id;
    name = name ?? service.name;
    estimated = estimated ?? Number(service.default_price);
    dental_kind = dental_kind ?? service.dental_kind ?? null;
  }

  if (!name) throw validationError([{ field: 'name', key: 'validation.required' }]);
  if (estimated === undefined) throw validationError([{ field: 'estimated_price', key: 'validation.required' }]);

  // Because prices are a locked group on accepted/in_progress plans, a new item's prices are only
  // reachable here when the caller passed the `prices` group check above (approver, op = create).
  if (data.estimated_price !== undefined || data.discount !== undefined) {
    await assertGroupsAllowed(status, actor, 'create', ['prices']);
  }

  const discount = data.discount !== undefined ? Number(data.discount) : 0;

  const tooth_number = (data.tooth_number as number | undefined) ?? null;
  let tooth_surfaces = dedupeSurfaces((data.tooth_surfaces as string[] | undefined) ?? []);
  if (tooth_number) {
    const allowed = surfacesFor(tooth_number);
    const invalid = tooth_surfaces.some((s) => !allowed.includes(s));
    if (invalid) throw badRequest('errors.surface_not_on_tooth');
  } else {
    tooth_surfaces = [];
    dental_kind = null;
  }

  let provider_id: string | null = null;
  if (data.provider_id) {
    const target = await repo.findProvider(data.provider_id as string, actor.organization_id);
    if (!target || !target.is_provider) throw validationError([{ field: 'provider_id', key: 'errors.providers_only' }]);
    provider_id = data.provider_id as string;
  }

  const final_price = computeFinal(estimated, discount);

  let created: { id: string } | undefined;
  await repo.withPlanLock(plan.id, async (tx) => {
    const lockedPlan = await repo.lockedPlanState(tx, plan.id);
    await assertGroupsAllowed(lockedPlan.status as PlanStatus, actor, 'create', ['content']);
    if (!(await repo.findActivePhaseState(tx, phaseId, plan.id))) throw notFound('errors.treatment_phase_not_found');
    if (data.estimated_price !== undefined || data.discount !== undefined) {
      await assertGroupsAllowed(lockedPlan.status as PlanStatus, actor, 'create', ['prices']);
    }
    const maxSort = await repo.maxItemSortOrder(phaseId, tx);
    const sort_order = (data.sort_order as number | undefined) ?? (maxSort._max.sort_order ?? 0) + 1;
    created = await repo.createItem(tx, {
      treatment_phase_id: phaseId,
      service_id,
      provider_id,
      tooth_number,
      tooth_surfaces,
      dental_kind,
      name,
      estimated_price: estimated,
      discount,
      final_price,
      notes: (data.notes as string | undefined) ?? null,
      sort_order,
    });
    await repo.recompute(tx, plan.id, {});
  });

  await invalidatePatient(plan.patient_id, plan.branch_id);
  return itemResult(created!.id, actor.organization_id);
};

const itemResult = async (itemId: string, organization_id: string) => {
  const item = await loadItem(itemId, organization_id);
  const plan = item.treatment_phase.treatment_plan;
  return { ...serializeItem(item as unknown as ItemRow), plan: planSummaryOf(plan) };
};

export const updateItem = async (id: string, body: Record<string, unknown>, actor: Actor) => {
  const item = await loadItem(id, actor.organization_id);
  const phase = item.treatment_phase;
  const plan = phase.treatment_plan;
  const status = plan.status as PlanStatus;

  const data = pick(body, ITEM_FIELDS) as Record<string, unknown>;

  const mapOverride: Record<string, EditGroup> = { provider_id: 'itemProvider', notes: 'itemNotes' };
  // `status: cancelled` is a `content` change per the field table (an open->cancelled transition).
  const fieldsForGroups = { ...data };
  const groups = groupsForFields(fieldsForGroups, mapOverride);
  await assertGroupsAllowed(status, actor, 'update', groups);

  if (status === 'completed' || status === 'cancelled') throw new AppError(409, 'errors.plan_not_editable', undefined, { status });

  const willChangeStatus = data.status !== undefined && data.status !== item.status;
  if (willChangeStatus) {
    assertItemTransition(item.status, data.status as never);
  }

  let service_id = item.service_id;
  let name = data.name !== undefined ? (data.name as string) : item.name;
  let dental_kind = data.dental_kind !== undefined ? (data.dental_kind as string | null) : item.dental_kind;
  if (data.service_id !== undefined) {
    if (data.service_id === null) {
      service_id = null;
    } else {
      const service = await repo.findService(data.service_id as string, plan.branch_id);
      if (!service) throw validationError([{ field: 'service_id', key: 'errors.service_not_found' }]);
      service_id = service.id;
    }
  }

  const estimated = data.estimated_price !== undefined ? Number(data.estimated_price) : toNumber(item.estimated_price);
  const discount = data.discount !== undefined ? Number(data.discount) : toNumber(item.discount);
  const final_price = computeFinal(estimated, discount);

  const tooth_number = data.tooth_number !== undefined ? (data.tooth_number as number | null) : item.tooth_number;
  let tooth_surfaces = data.tooth_surfaces !== undefined ? dedupeSurfaces(data.tooth_surfaces as string[]) : item.tooth_surfaces;
  if (tooth_number) {
    const allowed = surfacesFor(tooth_number);
    const invalid = tooth_surfaces.some((s) => !(allowed as readonly string[]).includes(s));
    if (invalid) throw badRequest('errors.surface_not_on_tooth');
  } else {
    tooth_surfaces = [];
    dental_kind = null;
  }

  let provider_id = item.provider_id;
  if (data.provider_id !== undefined) {
    if (data.provider_id === null) {
      provider_id = null;
    } else {
      const target = await repo.findProvider(data.provider_id as string, actor.organization_id);
      if (!target || !target.is_provider) throw validationError([{ field: 'provider_id', key: 'errors.providers_only' }]);
      provider_id = data.provider_id as string;
    }
  }

  if (data.scheduled_date !== undefined && status !== 'accepted' && status !== 'in_progress') {
    throw new AppError(409, 'errors.plan_not_editable', undefined, { status });
  }
  let scheduled_date = item.scheduled_date;
  let newStatus = item.status;
  if (data.scheduled_date !== undefined) {
    if (['completed', 'cancelled'].includes(item.status)) throw new AppError(409, 'errors.planned_procedure_not_open');
    if (data.scheduled_date === null) {
      scheduled_date = null;
      newStatus = 'planned';
    } else {
      scheduled_date = new Date(`${data.scheduled_date as string}T00:00:00.000Z`);
      newStatus = 'scheduled';
    }
  }
  if (willChangeStatus) newStatus = data.status as never;

  let discountClamped = false;
  let recomputeResult: repo.RecomputeResult | undefined;
  await repo.withPlanLock(plan.id, async (tx) => {
    const lockedPlan = await repo.lockedPlanState(tx, plan.id);
    const lockedStatus = lockedPlan.status as PlanStatus;
    await assertGroupsAllowed(lockedStatus, actor, 'update', groups);
    if (lockedStatus === 'completed' || lockedStatus === 'cancelled') {
      throw new AppError(409, 'errors.plan_not_editable', undefined, { status: lockedStatus });
    }
    const currentItem = await repo.findItemState(tx, id);
    if (!currentItem) throw notFound('errors.planned_procedure_not_found');
    if (data.status !== undefined && currentItem.status !== data.status) assertItemTransition(currentItem.status as ItemStatus, data.status as never);
    if (data.scheduled_date !== undefined && (currentItem.status === 'completed' || currentItem.status === 'cancelled')) {
      throw new AppError(409, 'errors.planned_procedure_not_open');
    }
    await repo.updateItemFields(tx, id, {
      service_id,
      name,
      dental_kind: dental_kind as never,
      estimated_price: estimated,
      discount,
      final_price,
      tooth_number,
      tooth_surfaces,
      provider_id,
      ...(data.scheduled_date !== undefined ? { scheduled_date } : {}),
      ...(data.scheduled_date !== undefined || data.status !== undefined ? { status: newStatus } : {}),
      ...(data.notes !== undefined ? { notes: data.notes as string | null } : {}),
      ...(data.sort_order !== undefined ? { sort_order: data.sort_order as number } : {}),
    });
    const clamp = lockedStatus === 'accepted' || lockedStatus === 'in_progress';
    if (!clamp) {
      const nonCancelledEstimated = await repo.estimatedTotalExcluding(tx, plan.id, newStatus === 'cancelled' ? id : undefined);
      assertDiscountBound(nonCancelledEstimated, toNumber(lockedPlan.total_discount));
    }
    recomputeResult = await repo.recompute(tx, plan.id, { clampDiscount: clamp });
    discountClamped = recomputeResult.discountClamped;
  });

  if (data.scheduled_date !== undefined && recomputeResult && recomputeResult.before !== recomputeResult.after) {
    await auditService.record({
      organization_id: actor.organization_id,
      branch_id: actor.branch_id,
      user_id: actor.id,
      action: 'update',
      entity_type: 'treatment_plan',
      entity_id: plan.id,
      description: `schedule:${id}`,
      changes: { status: { before: recomputeResult.before, after: recomputeResult.after } },
      ip_address: null,
      user_agent: null,
    });
  }

  if (discountClamped) {
    await auditService.record({
      organization_id: actor.organization_id,
      branch_id: actor.branch_id,
      user_id: actor.id,
      action: 'update',
      entity_type: 'treatment_plan',
      entity_id: plan.id,
      description: 'discount-clamped',
      changes: null,
      ip_address: null,
      user_agent: null,
    });
  }

  await invalidatePatient(plan.patient_id, plan.branch_id);
  return itemResult(id, actor.organization_id);
};

export const removeItem = async (id: string, actor: Actor) => {
  const item = await loadItem(id, actor.organization_id);
  const phase = item.treatment_phase;
  const plan = phase.treatment_plan;
  const status = plan.status as PlanStatus;
  await assertGroupsAllowed(status, actor, 'update', ['removeItem']);

  await repo.withPlanLock(plan.id, async (tx) => {
    const lockedPlan = await repo.lockedPlanState(tx, plan.id);
    await assertGroupsAllowed(lockedPlan.status as PlanStatus, actor, 'update', ['removeItem']);
    const currentItem = await repo.findItemState(tx, id);
    if (!currentItem) throw notFound('errors.planned_procedure_not_found');
    const totalEstimated = await repo.estimatedTotalExcluding(tx, plan.id, id);
    assertDiscountBound(totalEstimated, toNumber(lockedPlan.total_discount));
    await repo.softDeleteItem(tx, id, new Date());
    await repo.recompute(tx, plan.id, {});
  });

  await invalidatePatient(plan.patient_id, plan.branch_id);
  return { id };
};

// ---- bulk tooth planning (US7, T062, FR-027) -----------------------------------------------------

/** `POST /treatment-phases/:id/procedures/bulk` — one whole-tooth item per tooth from the given
 * service, draft plans only, all-or-nothing. */
export const addItemsForTeeth = async (phaseId: string, body: Record<string, unknown>, actor: Actor) => {
  const phase = await loadPhase(phaseId, actor.organization_id);
  const plan = phase.treatment_plan;
  const status = plan.status as PlanStatus;
  if (status !== 'draft') throw new AppError(409, 'errors.plan_not_editable', undefined, { status });

  const service = await repo.findService(body.service_id as string, plan.branch_id);
  if (!service) throw validationError([{ field: 'service_id', key: 'errors.service_not_found' }]);

  const toothNumbers = (body.tooth_numbers as number[]).map(Number);

  let provider_id: string | null = null;
  if (body.provider_id) {
    const target = await repo.findProvider(body.provider_id as string, actor.organization_id);
    if (!target || !target.is_provider) throw validationError([{ field: 'provider_id', key: 'errors.providers_only' }]);
    provider_id = body.provider_id as string;
  }

  const discount = body.discount !== undefined ? Number(body.discount) : 0;
  const estimated = Number(service.default_price);
  const final_price = computeFinal(estimated, discount);

  let sort_order = 0;
  const createdIds: string[] = [];
  await repo.withPlanLock(plan.id, async (tx) => {
    const lockedStatus = (await repo.lockedPlanState(tx, plan.id)).status;
    if (lockedStatus !== 'draft') throw new AppError(409, 'errors.plan_not_editable', undefined, { status: lockedStatus });
    if (!(await repo.findActivePhaseState(tx, phaseId, plan.id))) throw notFound('errors.treatment_phase_not_found');
    const maxSort = await repo.maxItemSortOrder(phaseId, tx);
    sort_order = maxSort._max.sort_order ?? 0;
    for (const tooth_number of toothNumbers) {
      sort_order += 1;
      const created = await repo.createItem(tx, {
        treatment_phase_id: phaseId,
        service_id: service.id,
        provider_id,
        tooth_number,
        tooth_surfaces: [],
        dental_kind: service.dental_kind ?? null,
        name: service.name,
        estimated_price: estimated,
        discount,
        final_price,
        notes: (body.notes as string | undefined) ?? null,
        sort_order,
      });
      createdIds.push(created.id);
    }
    await repo.recompute(tx, plan.id, {});
  });

  for (const itemId of createdIds) {
    await auditService.record({
      organization_id: actor.organization_id,
      branch_id: actor.branch_id,
      user_id: actor.id,
      action: 'create',
      entity_type: 'planned_procedure',
      entity_id: itemId,
      description: `bulk:${phaseId}`,
      changes: null,
      ip_address: null,
      user_agent: null,
    });
  }

  await invalidatePatient(plan.patient_id, plan.branch_id);
  return { detail: serializeDetail(await loadPlan(plan.id, actor.organization_id)), count: createdIds.length };
};

// ---- planned work source (US5, T051, research R12) -------------------------------------------------

/** `registerPlannedWorkSource` handler — open tooth items for the odontogram planned layer. */
export const loadPlannedWork = async (patientId: string, organization_id: string): Promise<PlannedToothItem[]> => {
  const rows = await repo.findPlannedToothItems(patientId, organization_id);
  return rows.map((row) => ({
    id: row.id,
    plan_id: row.treatment_phase.treatment_plan.id,
    plan_number: row.treatment_phase.treatment_plan.plan_number,
    name: row.name,
    dental_kind: row.dental_kind as PlannedToothItem['dental_kind'],
    surfaces: row.tooth_surfaces,
    status: row.status,
    scheduled_date: row.scheduled_date,
    tooth_number: row.tooth_number!,
  }));
};

// ---- linking visit procedures to planned items (US3, T036) ----------------------------------------

type LinkItem = NonNullable<Awaited<ReturnType<typeof repo.findItemByProcedureId>>>;

const hasPlanWrite = async (userId: string): Promise<boolean> => {
  const perms = await permissionService.effectivePermissions(userId);
  return !!perms?.some((p) => p.resource === 'treatment_plans' && p.action === 'write');
};

const isPlanClosed = async (planId: string, organization_id: string): Promise<boolean> => {
  const plan = await loadPlan(planId, organization_id);
  return isClosedPlan({ status: plan.status as PlanStatus, amendments: plan.amendments });
};

/**
 * `beforeProcedureSave` handler (contracts/clinical-hooks.md) — validates a requested
 * `planned_procedure_id` link before anything is persisted. Four branches, first match wins.
 */
/**
 * Audit C4-24 (MVP v1.61.1 §11): a procedure linked to a planned item on a tooth the procedure does not name - the plan would mark the planned
 * tooth done for work done on another. The save goes through; the answer carries a warning (the dialog pre-fills the item's tooth, but it can be changed).
 */
const toothWarning = (plannedTooth: number | null, procedureTooth: number | null | undefined): { warnings?: string[] } =>
  plannedTooth != null && plannedTooth !== (procedureTooth ?? null) ? { warnings: ['treatment_plan.tooth_differs'] } : {};

export const validatePlannedLink = async (ctx: BeforeProcedureSaveContext): Promise<ProcedureDerivations> => {
  const previousLink = ctx.existingProcedure?.planned_procedure_id ?? null;
  const requested = ctx.planned_procedure_id;

  // 1. A cancelled visit never completes an item — no checks, keep the stored value.
  if (ctx.encounter.status === 'cancelled') {
    return { treatment_plan_id: ctx.existingProcedure?.treatment_plan_id ?? null };
  }

  // 2. Clearing a link (requested === null).
  if (requested === null) {
    if (previousLink !== null && !(await hasPlanWrite(ctx.actor.id))) {
      throw forbidden('errors.plan_link_forbidden');
    }
    return { treatment_plan_id: null };
  }

  // 3. Unchanged link — no permission check, no refusal; whether it completes is decided at reconcile.
  if (requested === previousLink) {
    const item = await repo.findItem(requested, ctx.actor.organization_id);
    if (!item) return { treatment_plan_id: null };
    return { treatment_plan_id: item.treatment_phase.treatment_plan_id, planned_kind: item.dental_kind as ProcedureDerivations['planned_kind'], ...toothWarning(item.tooth_number, ctx.tooth_number) };
  }

  // 4. A new or different link.
  if (!(await hasPlanWrite(ctx.actor.id))) throw forbidden('errors.plan_link_forbidden');
  const item = await repo.findItem(requested, ctx.actor.organization_id);
  if (!item) throw notFound('errors.planned_procedure_not_found');
  const plan = item.treatment_phase.treatment_plan;
  if (plan.patient_id !== ctx.encounter.patient_id) {
    throw new AppError(409, 'errors.planned_procedure_not_linkable', { reason: 'other_patient' });
  }
  if (!(LINKABLE_PLAN_STATUSES as readonly string[]).includes(plan.status)) {
    throw new AppError(409, 'errors.planned_procedure_not_linkable', { reason: 'plan_state' });
  }
  if (!(OPEN_ITEM_STATUSES as readonly string[]).includes(item.status)) {
    throw new AppError(409, 'errors.planned_procedure_not_linkable', { reason: 'not_open' });
  }
  return { treatment_plan_id: plan.id, planned_kind: item.dental_kind as ProcedureDerivations['planned_kind'], ...toothWarning(item.tooth_number, ctx.tooth_number) };
};

/** Reopens (or, in a closed plan, cancels — FR-015) the item this procedure used to complete. */
const revertItem = async (
  item: LinkItem,
  actorCtx: { id: string; organization_id: string; branch_id: string },
  description: string,
): Promise<void> => {
  const plan = item.treatment_phase.treatment_plan;
  const closed = await isPlanClosed(plan.id, actorCtx.organization_id);
  const newStatus: ItemStatus = closed ? 'cancelled' : item.scheduled_date ? 'scheduled' : 'planned';
  assertItemTransition(item.status as ItemStatus, newStatus, { correction: true });

  await repo.withPlanLock(plan.id, async (tx) => {
    await repo.updateItemFields(tx, item.id, { status: newStatus, procedure_id: null, completed_date: null });
    await repo.recompute(tx, plan.id, { clampDiscount: true });
  });

  await auditService.record({
    organization_id: actorCtx.organization_id,
    branch_id: actorCtx.branch_id,
    user_id: actorCtx.id,
    action: 'update',
    entity_type: 'planned_procedure',
    entity_id: item.id,
    description,
    changes: { status: { before: item.status, after: newStatus } },
    ip_address: null,
    user_agent: null,
  });

  await invalidatePatient(plan.patient_id, plan.branch_id);
};

/** Completes the named item from a saved procedure — only when it is still open and its plan is
 * accepted/in_progress; otherwise the caller leaves the link inert. */
const completeItemFromProcedure = async (item: LinkItem, ctx: ProcedureSavedContext): Promise<void> => {
  const plan = item.treatment_phase.treatment_plan;
  assertItemTransition(item.status as ItemStatus, 'completed');

  await repo.withPlanLock(plan.id, async (tx) => {
    await repo.updateItemFields(tx, item.id, { status: 'completed', procedure_id: ctx.procedure.id, completed_date: ctx.encounter.encounter_date });
    await repo.recompute(tx, plan.id, {});
  });

  await auditService.record({
    organization_id: ctx.actor.organization_id,
    branch_id: ctx.actor.branch_id,
    user_id: ctx.actor.id,
    action: 'update',
    entity_type: 'planned_procedure',
    entity_id: item.id,
    description: `procedure:${ctx.procedure.id}`,
    changes: { status: { before: item.status, after: 'completed' } },
    ip_address: null,
    user_agent: null,
  });

  await invalidatePatient(plan.patient_id, plan.branch_id);
};

/** Reopen the completed plan item before the procedure removal transaction commits. */
export const reconcileRemovedProcedure = async ({ tx, actor, procedure }: GuardProcedureChangeContext) => {
  const linked = await repo.findItemByProcedureId(procedure.id, actor.organization_id, tx);
  if (!linked) return;
  const planId = linked.treatment_phase.treatment_plan.id;
  const plan = await repo.lockPlanCorrectionState(tx, planId);
  const item = await repo.findItemByProcedureId(procedure.id, actor.organization_id, tx);
  if (!item) return;
  const status = isClosedPlan(plan) ? 'cancelled' : item.scheduled_date ? 'scheduled' : 'planned';
  assertItemTransition(item.status, status, { correction: true });
  await repo.updateItemFields(tx, item.id, { status, procedure_id: null, completed_date: null });
  await repo.recompute(tx, planId, { clampDiscount: true });
};

/** `onProcedureSaved` handler (research R3/R4) — idempotent reconcile after every procedure write. */
export const reconcileProcedureLink = async (ctx: ProcedureSavedContext): Promise<void> => {
  const linkedByThis = await repo.findItemByProcedureId(ctx.procedure.id, ctx.actor.organization_id);
  if (linkedByThis && (ctx.procedure.status === 'cancelled' || linkedByThis.id !== ctx.procedure.planned_procedure_id)) {
    await revertItem(linkedByThis, ctx.actor, `correction:procedure:${ctx.procedure.id}`);
  }

  const newLink = ctx.procedure.planned_procedure_id;
  if (newLink && ctx.procedure.status === 'completed' && ctx.encounter.status !== 'cancelled') {
    const item = (await repo.findItem(newLink, ctx.actor.organization_id)) as unknown as LinkItem | null;
    if (
      item &&
      item.procedure_id !== ctx.procedure.id &&
      (OPEN_ITEM_STATUSES as readonly string[]).includes(item.status) &&
      (LINKABLE_PLAN_STATUSES as readonly string[]).includes(item.treatment_phase.treatment_plan.status)
    ) {
      await completeItemFromProcedure(item, ctx);
    }
  }

  // 056 (MVP v1.56 §9, FR-002): a visit that records work of a plan is a session of it - the first plan wins.
  const planId = ctx.procedure.treatment_plan_id ?? ctx.derived.treatment_plan_id ?? null;
  if (planId && ctx.procedure.status === 'completed' && ctx.encounter.status !== 'cancelled') await linkVisitToPlan(ctx.encounter.id, planId);
};

/** `onEncounterCancelled` handler — reverts every item completed by a procedure of that encounter. */
export const revertForEncounter = async (ctx: EncounterCancelledContext): Promise<void> => {
  const items = (await repo.findItemsByEncounter(ctx.encounter.id)) as unknown as LinkItem[];
  for (const item of items) {
    await revertItem(item, ctx.actor, `correction:encounter:${ctx.encounter.id}`);
  }
};

// ---- manual completion (US3, T036) -----------------------------------------------------------------

const assertProcedureLinkable = async (
  procedureId: string, itemId: string, patientId: string, organization_id: string, tx?: Prisma.TransactionClient,
) => {
  const procedure = await repo.findProcedureForLink(procedureId, organization_id, tx);
  if (!procedure) throw badRequest('errors.procedure_not_linkable');
  if (procedure.patient_id !== patientId) throw badRequest('errors.procedure_not_linkable');
  if (procedure.status !== 'completed') throw badRequest('errors.procedure_not_linkable');
  if (procedure.encounter.status === 'cancelled') throw badRequest('errors.procedure_not_linkable');
  const linkedItem = await repo.findItemByProcedureId(procedureId, organization_id, tx);
  if (linkedItem && linkedItem.id !== itemId) throw badRequest('errors.procedure_not_linkable');
  return procedure;
};

const todayIso = (): string => new Date().toISOString().slice(0, 10);

export const completeItem = async (id: string, body: Record<string, unknown>, actor: Actor) => {
  const item = await loadItem(id, actor.organization_id);
  const phase = item.treatment_phase;
  const plan = phase.treatment_plan;
  const status = plan.status as PlanStatus;
  if (status !== 'accepted' && status !== 'in_progress') throw new AppError(409, 'errors.plan_not_editable', undefined, { status });
  assertItemTransition(item.status as ItemStatus, 'completed');

  const data = pick(body, ['completed_date', 'procedure_id']) as Record<string, unknown>;

  const completedDateStr = (data.completed_date as string | undefined) ?? todayIso();
  if (completedDateStr > todayIso()) throw validationError([{ field: 'completed_date', key: 'validation.future_date' }]);
  const completed_date = new Date(`${completedDateStr}T00:00:00.000Z`);

  const procedure_id = (data.procedure_id as string | undefined) ?? null;
  const persistCompletion = async (tx: Prisma.TransactionClient) => {
    const lockedPlan = await repo.lockedPlanState(tx, plan.id);
    if (lockedPlan.status !== 'accepted' && lockedPlan.status !== 'in_progress') {
      throw new AppError(409, 'errors.plan_not_editable', undefined, { status: lockedPlan.status });
    }
    const currentItem = await repo.findItemState(tx, id);
    if (!currentItem) throw notFound('errors.planned_procedure_not_found');
    assertItemTransition(currentItem.status as ItemStatus, 'completed');
    await repo.updateItemFields(tx, id, { status: 'completed', completed_date, procedure_id });
    if (procedure_id) {
      // v1.63.8 (spec §12 rule 44): relinking a procedure to another plan item is a change billing locks while the procedure is billed - the same guard as a procedure save.
      const current = await repo.findProcedureForGuard(tx, procedure_id);
      if (current && current.planned_procedure_id !== id) {
        await runGuardProcedureChange({ tx, actor: { id: actor.id, organization_id: actor.organization_id, branch_id: actor.branch_id }, procedure: current, changes: ['plan_link'] });
      }
      await repo.updateProcedureLink(tx, procedure_id, { planned_procedure_id: id, treatment_plan_id: plan.id });
    }
    await repo.recompute(tx, plan.id, {});
  };

  if (procedure_id) {
    const candidate = await repo.findProcedureForLink(procedure_id, actor.organization_id);
    if (!candidate) throw badRequest('errors.procedure_not_linkable');
    await repo.withEncounterAndPlanLock(candidate.encounter.id, plan.id, async (tx) => {
      await assertEncounterProviderResponsible(candidate.encounter.id, actor, tx);
      const current = await assertProcedureLinkable(procedure_id, id, plan.patient_id, actor.organization_id, tx);
      if (current.encounter.id !== candidate.encounter.id) throw new AppError(409, 'errors.procedure_not_linkable');
      await persistCompletion(tx);
    });
  } else {
    await repo.withPlanLock(plan.id, persistCompletion);
  }

  await auditService.record({
    organization_id: actor.organization_id,
    branch_id: actor.branch_id,
    user_id: actor.id,
    action: 'update',
    entity_type: 'planned_procedure',
    entity_id: id,
    description: `manual-complete:${id}`,
    changes: { status: { before: item.status, after: 'completed' } },
    ip_address: null,
    user_agent: null,
  });

  await invalidatePatient(plan.patient_id, plan.branch_id);
  return itemResult(id, actor.organization_id);
};
