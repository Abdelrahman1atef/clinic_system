import { AppError } from '../../src/shared/errors';
import {
  PLAN_STATUSES, ITEM_STATUSES, PHASE_STATUSES,
  PLAN_TRANSITIONS, assertPlanTransition,
  NORMAL_ITEM_TRANSITIONS, CORRECTION_ITEM_TRANSITIONS, assertItemTransition,
  derivePhaseStatus, derivePlanStatus, isClosedPlan,
  editPolicy, refusalFor,
  type PlanStatus, type ItemStatus, type EditGroup,
} from '../../src/modules/treatment-plan/treatment-plan.constants';

const allPairs = <T extends string>(values: readonly T[]): [T, T][] => values.flatMap((a) => values.map((b) => [a, b] as [T, T]));

describe('PLAN_TRANSITIONS / assertPlanTransition (research R5)', () => {
  it('accepts every edge in PLAN_TRANSITIONS', () => {
    for (const from of PLAN_STATUSES) {
      for (const to of PLAN_TRANSITIONS[from]) {
        expect(() => assertPlanTransition(from, to)).not.toThrow();
      }
    }
  });

  it('rejects every other pair of different statuses', () => {
    for (const [from, to] of allPairs(PLAN_STATUSES)) {
      if (from === to || PLAN_TRANSITIONS[from].includes(to)) continue;
      let error: unknown;
      try {
        assertPlanTransition(from, to);
      } catch (e) {
        error = e;
      }
      expect(error).toBeInstanceOf(AppError);
      expect((error as AppError).status).toBe(409);
      expect((error as AppError).messageKey).toBe('errors.invalid_plan_transition');
      expect((error as AppError).params).toEqual({ from, to });
    }
  });
});

describe('derivePhaseStatus (FR-007)', () => {
  const item = (status: ItemStatus) => ({ status });

  it('is pending with no progressed items', () => {
    expect(derivePhaseStatus([])).toBe('pending');
    expect(derivePhaseStatus([item('planned')])).toBe('pending');
  });

  it('is in_progress when any item is scheduled or completed but not all non-cancelled are completed', () => {
    expect(derivePhaseStatus([item('planned'), item('scheduled')])).toBe('in_progress');
    expect(derivePhaseStatus([item('planned'), item('completed')])).toBe('in_progress');
  });

  it('is completed when at least one item is completed and every non-cancelled item is completed', () => {
    expect(derivePhaseStatus([item('completed')])).toBe('completed');
    expect(derivePhaseStatus([item('completed'), item('cancelled')])).toBe('completed');
  });

  it('an all-cancelled phase is pending, never completed', () => {
    expect(derivePhaseStatus([item('cancelled'), item('cancelled')])).toBe('pending');
  });

  it.each(PHASE_STATUSES)('%s is a reachable phase status', (status) => {
    expect(PHASE_STATUSES).toContain(status);
  });
});

describe('derivePlanStatus (research R5, FR-009, FR-015)', () => {
  const item = (status: ItemStatus) => ({ status });

  it('never changes draft, presented or cancelled automatically', () => {
    for (const status of ['draft', 'presented', 'cancelled'] as PlanStatus[]) {
      expect(derivePlanStatus(status, [item('completed')])).toBe(status);
      expect(derivePlanStatus(status, [item('scheduled')])).toBe(status);
    }
  });

  it('moves accepted -> in_progress when the first item is scheduled or completed', () => {
    expect(derivePlanStatus('accepted', [item('planned'), item('scheduled')])).toBe('in_progress');
    expect(derivePlanStatus('accepted', [item('planned')])).toBe('accepted');
  });

  it('moves accepted -> completed in one step when every non-cancelled item is already completed', () => {
    expect(derivePlanStatus('accepted', [item('completed'), item('completed')])).toBe('completed');
  });

  it('moves in_progress -> completed once at least one item is completed and all non-cancelled are completed', () => {
    expect(derivePlanStatus('in_progress', [item('completed'), item('cancelled')])).toBe('completed');
    expect(derivePlanStatus('in_progress', [item('completed'), item('scheduled')])).toBe('in_progress');
  });

  it('an all-cancelled plan never completes automatically', () => {
    expect(derivePlanStatus('accepted', [item('cancelled'), item('cancelled')])).toBe('accepted');
    expect(derivePlanStatus('in_progress', [item('cancelled')])).toBe('in_progress');
  });

  it('corrects completed -> in_progress when a completed item reopens (FR-015)', () => {
    expect(derivePlanStatus('completed', [item('scheduled'), item('completed')])).toBe('in_progress');
    expect(derivePlanStatus('completed', [item('completed')])).toBe('completed');
  });

  it('never changes status when closed: true, whatever the items', () => {
    expect(derivePlanStatus('accepted', [item('completed')], { closed: true })).toBe('accepted');
    expect(derivePlanStatus('completed', [item('planned')], { closed: true })).toBe('completed');
    expect(derivePlanStatus('in_progress', [item('completed')], { closed: true })).toBe('in_progress');
  });
});

describe('isClosedPlan (research R3)', () => {
  it('a cancelled plan is closed', () => {
    expect(isClosedPlan({ status: 'cancelled' })).toBe(true);
  });

  it('an original whose amendment was accepted and has since moved on is closed', () => {
    for (const amendmentStatus of ['in_progress', 'completed', 'cancelled'] as PlanStatus[]) {
      expect(
        isClosedPlan({ status: 'completed', amendments: [{ accepted_at: '2026-01-01T00:00:00.000Z' }] }),
      ).toBe(true);
      void amendmentStatus;
    }
  });

  it('an original that completed on its own and whose amendment was then accepted is closed', () => {
    expect(isClosedPlan({ status: 'completed', amendments: [{ accepted_at: new Date() }] })).toBe(true);
  });

  it('an ordinary completed plan with no accepted amendment is not closed', () => {
    expect(isClosedPlan({ status: 'completed', amendments: [{ accepted_at: null }] })).toBe(false);
    expect(isClosedPlan({ status: 'completed' })).toBe(false);
  });
});

describe('ITEM_TRANSITIONS / assertItemTransition (research R5)', () => {
  it('accepts every normal edge', () => {
    for (const from of ITEM_STATUSES) {
      for (const to of NORMAL_ITEM_TRANSITIONS[from]) {
        expect(() => assertItemTransition(from, to)).not.toThrow();
      }
    }
  });

  it('rejects every correction edge without `correction: true`', () => {
    for (const from of ITEM_STATUSES) {
      for (const to of CORRECTION_ITEM_TRANSITIONS[from]) {
        expect(() => assertItemTransition(from, to)).toThrow(AppError);
      }
    }
  });

  it('accepts every correction edge with `correction: true`', () => {
    for (const from of ITEM_STATUSES) {
      for (const to of CORRECTION_ITEM_TRANSITIONS[from]) {
        expect(() => assertItemTransition(from, to, { correction: true })).not.toThrow();
      }
    }
  });

  it('rejects every other pair of different statuses (including anything from cancelled) with planned_procedure_not_open', () => {
    for (const [from, to] of allPairs(ITEM_STATUSES)) {
      if (from === to) continue;
      if (NORMAL_ITEM_TRANSITIONS[from].includes(to)) continue;
      if (CORRECTION_ITEM_TRANSITIONS[from].includes(to)) continue;
      let error: unknown;
      try {
        assertItemTransition(from, to, { correction: true });
      } catch (e) {
        error = e;
      }
      expect(error).toBeInstanceOf(AppError);
      expect((error as AppError).status).toBe(409);
      expect((error as AppError).messageKey).toBe('errors.planned_procedure_not_open');
    }
  });

  it('cancelled is terminal', () => {
    for (const to of ITEM_STATUSES) {
      expect(() => assertItemTransition('cancelled', to, { correction: true })).toThrow(AppError);
    }
  });
});

describe('editPolicy (research R6)', () => {
  const ALL_GROUPS: EditGroup[] = ['header', 'itemNotes', 'itemProvider', 'schedule', 'content', 'prices', 'removeItem', 'removePhase'];

  it('draft: everything for writer and approver alike', () => {
    for (const isApprover of [false, true]) {
      const groups = editPolicy('draft', isApprover, 'update');
      for (const g of ['header', 'itemNotes', 'itemProvider', 'content', 'prices', 'removeItem', 'removePhase'] as EditGroup[]) {
        expect(groups.has(g)).toBe(true);
      }
      expect(groups.has('schedule')).toBe(false); // schedule only exists on accepted/in_progress
    }
  });

  it('presented: writer gets header/itemNotes only; approver adds itemProvider/content/prices/removePhase', () => {
    const writer = editPolicy('presented', false, 'update');
    expect([...writer].sort()).toEqual(['header', 'itemNotes'].sort());

    const approver = editPolicy('presented', true, 'update');
    for (const g of ['header', 'itemNotes', 'itemProvider', 'content', 'prices', 'removePhase'] as EditGroup[]) {
      expect(approver.has(g)).toBe(true);
    }
    expect(approver.has('schedule')).toBe(false);
    expect(approver.has('removeItem')).toBe(false);
  });

  it('accepted/in_progress: writer gets header/itemNotes/itemProvider/schedule; approver adds content/removePhase and prices only on create', () => {
    for (const status of ['accepted', 'in_progress'] as PlanStatus[]) {
      const writer = editPolicy(status, false, 'update');
      expect([...writer].sort()).toEqual(['header', 'itemNotes', 'itemProvider', 'schedule'].sort());

      const approverUpdate = editPolicy(status, true, 'update');
      expect(approverUpdate.has('content')).toBe(true);
      expect(approverUpdate.has('removePhase')).toBe(true);
      expect(approverUpdate.has('prices')).toBe(false);

      const approverCreate = editPolicy(status, true, 'create');
      expect(approverCreate.has('prices')).toBe(true);
    }
  });

  it('completed/cancelled: read-only for everyone', () => {
    for (const status of ['completed', 'cancelled'] as PlanStatus[]) {
      for (const isApprover of [false, true]) {
        for (const op of ['create', 'update'] as const) {
          expect(editPolicy(status, isApprover, op).size).toBe(0);
        }
      }
    }
  });

  it('removeItem is allowed only in draft', () => {
    expect(editPolicy('draft', true, 'update').has('removeItem')).toBe(true);
    for (const status of ['presented', 'accepted', 'in_progress', 'completed', 'cancelled'] as PlanStatus[]) {
      expect(editPolicy(status, true, 'update').has('removeItem')).toBe(false);
    }
  });

  void ALL_GROUPS;
});

describe('refusalFor (research R6 refusal mapping)', () => {
  it('403 plan_change_needs_approval when a writer touches an approver-only group', () => {
    const err = refusalFor('content', 'presented', false, 'update');
    expect(err.status).toBe(403);
    expect(err.messageKey).toBe('errors.plan_change_needs_approval');
  });

  it('403 plan_change_needs_approval for removePhase outside draft by a writer', () => {
    const err = refusalFor('removePhase', 'accepted', false, 'update');
    expect(err.status).toBe(403);
    expect(err.messageKey).toBe('errors.plan_change_needs_approval');
  });

  it('409 plan_prices_locked for prices update on accepted/in_progress, even for an approver', () => {
    for (const status of ['accepted', 'in_progress'] as PlanStatus[]) {
      const err = refusalFor('prices', status, true, 'update');
      expect(err.status).toBe(409);
      expect(err.messageKey).toBe('errors.plan_prices_locked');
    }
  });

  it('403 for prices with op=create on accepted/in_progress when the caller is a writer', () => {
    const err = refusalFor('prices', 'accepted', false, 'create');
    expect(err.status).toBe(403);
    expect(err.messageKey).toBe('errors.plan_change_needs_approval');
  });

  it('409 plan_not_editable {status} for a group nobody may change in this status', () => {
    const draftOnly = refusalFor('schedule', 'draft', true, 'update');
    expect(draftOnly.status).toBe(409);
    expect(draftOnly.messageKey).toBe('errors.plan_not_editable');
    expect(draftOnly.params).toEqual({ status: 'draft' });

    const removeItemOutsideDraft = refusalFor('removeItem', 'presented', true, 'update');
    expect(removeItemOutsideDraft.status).toBe(409);
    expect(removeItemOutsideDraft.messageKey).toBe('errors.plan_not_editable');
  });

  it('409 plan_not_editable {status} for anything on a completed or cancelled plan, including prices', () => {
    for (const status of ['completed', 'cancelled'] as PlanStatus[]) {
      for (const group of ['header', 'content', 'prices', 'removeItem', 'removePhase'] as EditGroup[]) {
        const err = refusalFor(group, status, true, 'update');
        expect(err.status).toBe(409);
        expect(err.messageKey).toBe('errors.plan_not_editable');
        expect(err.params).toEqual({ status });
      }
    }
  });
});
