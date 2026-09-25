import { $Enums } from '@prisma/client';
import { AppError, forbidden } from '../../shared/errors';

export const PLAN_STATUSES = Object.values($Enums.TreatmentPlanStatus) as readonly $Enums.TreatmentPlanStatus[];
export const PHASE_STATUSES = Object.values($Enums.TreatmentPhaseStatus) as readonly $Enums.TreatmentPhaseStatus[];
export const ITEM_STATUSES = Object.values($Enums.PlannedProcedureStatus) as readonly $Enums.PlannedProcedureStatus[];
export const ACKNOWLEDGMENT_METHODS = Object.values($Enums.AcknowledgmentMethod) as readonly $Enums.AcknowledgmentMethod[];
export const DENTAL_KINDS = Object.values($Enums.DentalProcedureKind) as readonly string[];

export type PlanStatus = $Enums.TreatmentPlanStatus;
export type PhaseStatus = $Enums.TreatmentPhaseStatus;
export type ItemStatus = $Enums.PlannedProcedureStatus;
export type AcknowledgmentMethod = $Enums.AcknowledgmentMethod;

export const PLAN_NUMBER_PREFIX = 'TP-';
export const PLAN_NUMBER_WIDTH = 5;
export const SEQUENCE_NAME = 'treatment_plans';

export const OPEN_ITEM_STATUSES: readonly ItemStatus[] = ['planned', 'scheduled'];
export const DRAWN_PLAN_STATUSES: readonly PlanStatus[] = ['presented', 'accepted', 'in_progress'];
export const LINKABLE_PLAN_STATUSES: readonly PlanStatus[] = ['accepted', 'in_progress'];

// ---- plan state machine (research R5) -------------------------------------------------------------

/** Manual edges only — automatic edges live in `derivePlanStatus`. */
export const PLAN_TRANSITIONS: Record<PlanStatus, readonly PlanStatus[]> = {
  draft: ['presented', 'cancelled'],
  presented: ['accepted', 'cancelled'],
  accepted: ['cancelled'],
  in_progress: ['cancelled'],
  completed: [],
  cancelled: [],
};

export const assertPlanTransition = (from: PlanStatus, to: PlanStatus): void => {
  if (!PLAN_TRANSITIONS[from].includes(to)) {
    throw new AppError(409, 'errors.invalid_plan_transition', undefined, { from, to });
  }
};

interface ItemLike {
  status: ItemStatus;
}

/** Spec FR-007 — a phase's status follows its items. */
export const derivePhaseStatus = (items: readonly ItemLike[]): PhaseStatus => {
  const nonCancelled = items.filter((i) => i.status !== 'cancelled');
  const completedCount = nonCancelled.filter((i) => i.status === 'completed').length;
  if (completedCount > 0 && completedCount === nonCancelled.length) return 'completed';
  if (items.some((i) => i.status === 'scheduled' || i.status === 'completed')) return 'in_progress';
  return 'pending';
};

/**
 * Automatic plan-status edges (research R5, FR-009, FR-015): accepted -> in_progress -> completed,
 * and the v1.3 correction completed -> in_progress. `closed` (isClosedPlan) freezes the status.
 */
export const derivePlanStatus = (
  currentStatus: PlanStatus,
  items: readonly ItemLike[],
  opts: { closed?: boolean } = {},
): PlanStatus => {
  if (opts.closed) return currentStatus;
  if (currentStatus === 'draft' || currentStatus === 'presented' || currentStatus === 'cancelled') return currentStatus;

  const nonCancelled = items.filter((i) => i.status !== 'cancelled');
  const completedCount = nonCancelled.filter((i) => i.status === 'completed').length;
  const allCompleted = completedCount > 0 && completedCount === nonCancelled.length;
  const anyOpenProgress = items.some((i) => i.status === 'scheduled' || i.status === 'completed');

  if (currentStatus === 'accepted') {
    if (allCompleted) return 'completed';
    if (anyOpenProgress) return 'in_progress';
    return 'accepted';
  }
  if (currentStatus === 'in_progress') {
    return allCompleted ? 'completed' : 'in_progress';
  }
  if (currentStatus === 'completed') {
    return allCompleted ? 'completed' : 'in_progress';
  }
  return currentStatus;
};

interface AmendmentLike {
  accepted_at: Date | string | null;
}

/** Research R3 — cancelled, or an original whose amendment was ever accepted (whatever its status now). */
export const isClosedPlan = (plan: { status: PlanStatus; amendments?: readonly AmendmentLike[] }): boolean =>
  plan.status === 'cancelled' || (plan.amendments ?? []).some((a) => a.accepted_at != null);

// ---- item state machine (research R5) -------------------------------------------------------------

export const NORMAL_ITEM_TRANSITIONS: Record<ItemStatus, readonly ItemStatus[]> = {
  planned: ['scheduled', 'completed', 'cancelled'],
  scheduled: ['planned', 'completed', 'cancelled'],
  completed: [],
  cancelled: [],
};

/** Correction-only edges (FR-015, v1.3): refused unless `correction: true`. */
export const CORRECTION_ITEM_TRANSITIONS: Record<ItemStatus, readonly ItemStatus[]> = {
  planned: [],
  scheduled: [],
  completed: ['planned', 'scheduled', 'cancelled'],
  cancelled: [],
};

export const assertItemTransition = (from: ItemStatus, to: ItemStatus, opts: { correction?: boolean } = {}): void => {
  if (NORMAL_ITEM_TRANSITIONS[from].includes(to)) return;
  if (opts.correction && CORRECTION_ITEM_TRANSITIONS[from].includes(to)) return;
  throw new AppError(409, 'errors.planned_procedure_not_open');
};

// ---- change control (research R6) -----------------------------------------------------------------

export type EditGroup = 'header' | 'itemNotes' | 'itemProvider' | 'schedule' | 'content' | 'prices' | 'removeItem' | 'removePhase';
export type EditOp = 'create' | 'update';

/**
 * Which field groups may change, by plan status, caller role and whether an item is being added
 * (`create`) or changed (`update`) — research R6. Draft: everything for everyone. Presented: header +
 * item notes for writers, approvers add provider/content/prices/removePhase (empty phases only).
 * Accepted/in_progress: header/itemNotes/itemProvider/schedule for everyone; approvers add
 * content/removePhase, and `prices` only when adding a new item (existing prices stay locked).
 * Completed/cancelled: read-only.
 */
export const editPolicy = (status: PlanStatus, isApprover: boolean, op: EditOp): Set<EditGroup> => {
  const groups = new Set<EditGroup>();
  if (status === 'draft') {
    (['header', 'itemNotes', 'itemProvider', 'content', 'prices', 'removeItem', 'removePhase'] as EditGroup[]).forEach((g) => groups.add(g));
    return groups;
  }
  if (status === 'presented') {
    groups.add('header').add('itemNotes');
    if (isApprover) {
      groups.add('itemProvider').add('content').add('prices').add('removePhase');
    }
    return groups;
  }
  if (status === 'accepted' || status === 'in_progress') {
    groups.add('header').add('itemNotes').add('itemProvider').add('schedule');
    if (isApprover) {
      groups.add('content').add('removePhase');
      if (op === 'create') groups.add('prices');
    }
    return groups;
  }
  return groups; // completed / cancelled — read-only
};

/** Refusal mapping (research R6) for a group not in `editPolicy(status, isApprover, op)`. */
export const refusalFor = (group: EditGroup, status: PlanStatus, isApprover: boolean, op: EditOp): AppError => {
  if (status === 'completed' || status === 'cancelled') {
    return new AppError(409, 'errors.plan_not_editable', undefined, { status });
  }
  if (editPolicy(status, true, op).has(group) && !isApprover) {
    return forbidden('errors.plan_change_needs_approval');
  }
  if (group === 'prices' && (status === 'accepted' || status === 'in_progress')) {
    return new AppError(409, 'errors.plan_prices_locked');
  }
  return new AppError(409, 'errors.plan_not_editable', undefined, { status });
};

// ---- field lists ------------------------------------------------------------------------------------

export const PLAN_CREATE_FIELDS = ['patient_id', 'title', 'description', 'notes', 'encounter_id', 'provider_id', 'total_discount'] as const;
export const PLAN_UPDATE_FIELDS = ['title', 'description', 'notes', 'provider_id', 'total_discount'] as const;
export const PHASE_FIELDS = ['name', 'description', 'sort_order'] as const;
export const ITEM_FIELDS = [
  'service_id', 'provider_id', 'tooth_number', 'tooth_surfaces', 'dental_kind', 'name',
  'estimated_price', 'discount', 'status', 'scheduled_date', 'notes', 'sort_order',
] as const;

/** Spec FR-005/research R8 — draft/presented paths check the bound before writing (accepted/in_progress
 * cascades clamp instead, via `repository.recompute({ clampDiscount: true })`). */
export const assertDiscountBound = (totalEstimated: number, totalDiscount: number): void => {
  if (totalDiscount > totalEstimated) throw new AppError(409, 'errors.plan_discount_exceeds_total');
};

/** Field -> edit group (research R6 table), consulted by the service before writing. */
export const FIELD_GROUPS: Record<string, EditGroup> = {
  title: 'header',
  description: 'header',
  notes: 'header',
  item_notes: 'itemNotes',
  provider_id: 'content', // plan.provider_id — item provider is mapped separately by the caller
  item_provider_id: 'itemProvider',
  scheduled_date: 'schedule',
  service_id: 'content',
  name: 'content',
  tooth_number: 'content',
  tooth_surfaces: 'content',
  dental_kind: 'content',
  sort_order: 'content',
  status: 'content', // status: 'cancelled' only (validator-enforced)
  estimated_price: 'prices',
  discount: 'prices',
  total_discount: 'prices',
};
