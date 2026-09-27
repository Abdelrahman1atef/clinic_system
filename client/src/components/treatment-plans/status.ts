import type { BadgeVariant } from '../ui';
import type { PlannedProcedureStatus, TreatmentPhaseStatus, TreatmentPlanStatus } from '../../api/treatment-plans';

export const PLAN_STATUS_VARIANT: Record<TreatmentPlanStatus, BadgeVariant> = {
  draft: 'neutral',
  presented: 'info',
  accepted: 'primary',
  in_progress: 'warning',
  completed: 'success',
  cancelled: 'danger',
};

export const PHASE_STATUS_VARIANT: Record<TreatmentPhaseStatus, BadgeVariant> = {
  pending: 'neutral',
  in_progress: 'warning',
  completed: 'success',
};

export const ITEM_STATUS_VARIANT: Record<PlannedProcedureStatus, BadgeVariant> = {
  planned: 'neutral',
  scheduled: 'info',
  completed: 'success',
  cancelled: 'danger',
};

export type EditGroup = 'header' | 'itemNotes' | 'itemProvider' | 'schedule' | 'content' | 'prices' | 'removeItem' | 'removePhase';
export type EditOp = 'create' | 'update';

/**
 * Client mirror of the server's `editPolicy` (research R6) — for showing/hiding and enabling/disabling
 * controls only. The API is the enforcement point; every write is re-checked there.
 */
export const editPolicy = (status: TreatmentPlanStatus, isApprover: boolean, op: EditOp): Set<EditGroup> => {
  const groups = new Set<EditGroup>();
  if (status === 'draft') {
    (['header', 'itemNotes', 'itemProvider', 'content', 'prices', 'removeItem', 'removePhase'] as EditGroup[]).forEach((g) => groups.add(g));
    return groups;
  }
  if (status === 'presented') {
    groups.add('header').add('itemNotes');
    if (isApprover) groups.add('itemProvider').add('content').add('prices').add('removePhase');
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
  return groups; // completed / cancelled
};

export interface PlanActionFlags {
  canPresent: boolean;
  canAccept: boolean;
  canCancel: boolean;
  canAmend: boolean;
  canEditHeader: boolean;
  canEditContent: boolean;
  canCancelItem: boolean;
  canAddPhase: boolean;
  canAddItem: boolean;
  canEditItemNotes: boolean;
  canEditItemProvider: boolean;
  canSchedule: boolean;
  canEditPrices: boolean;
  canRemoveItem: boolean;
  canRemovePhase: boolean;
  isReadOnly: boolean;
}

/** Mirrors research R6 to decide which buttons/inputs a plan page shows (`can` = `usePermissions().can`). */
export const planActions = (
  status: TreatmentPlanStatus,
  can: (resource: string, action: string) => boolean,
  isApprover: boolean,
  op: EditOp = 'update',
): PlanActionFlags => {
  const write = can('treatment_plans', 'write');
  const groups = editPolicy(status, isApprover, op);
  const createGroups = editPolicy(status, isApprover, 'create');

  return {
    canPresent: write && status === 'draft',
    canAccept: write && status === 'presented',
    canCancel: write && ['draft', 'presented', 'accepted', 'in_progress'].includes(status),
    canAmend: write && ['presented', 'accepted', 'in_progress'].includes(status),
    canEditHeader: write && groups.has('header'),
    /** 013 B011-5: phases (edit/reorder) and item content — the server's `content` group. */
    canEditContent: write && groups.has('content'),
    /** 013 B011-1: cancel an open item of a presented/accepted/in-progress plan (draft items are removed). */
    canCancelItem: write && status !== 'draft' && groups.has('content'),
    canAddPhase: write && (status === 'draft' || createGroups.has('content')),
    canAddItem: write && createGroups.has('content'),
    canEditItemNotes: write && groups.has('itemNotes'),
    canEditItemProvider: write && groups.has('itemProvider'),
    canSchedule: write && groups.has('schedule'),
    canEditPrices: write && groups.has('prices'),
    canRemoveItem: write && groups.has('removeItem'),
    canRemovePhase: write && groups.has('removePhase'),
    isReadOnly: status === 'completed' || status === 'cancelled',
  };
};
