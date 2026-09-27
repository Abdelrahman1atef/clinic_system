import { describe, it, expect } from 'vitest';
import { planActions } from '../../../components/treatment-plans/status';
import type { TreatmentPlanStatus } from '../../../api/treatment-plans';

const writer = (resource: string, action: string) => resource === 'treatment_plans' && (action === 'read' || action === 'write');

describe('planActions — content and item cancellation (013 B011-1, B011-5)', () => {
  const cases: [TreatmentPlanStatus, boolean, { content: boolean; cancelItem: boolean }][] = [
    ['draft', false, { content: true, cancelItem: false }],
    ['draft', true, { content: true, cancelItem: false }],
    ['presented', false, { content: false, cancelItem: false }],
    ['presented', true, { content: true, cancelItem: true }],
    ['accepted', false, { content: false, cancelItem: false }],
    ['accepted', true, { content: true, cancelItem: true }],
    ['in_progress', true, { content: true, cancelItem: true }],
    ['completed', true, { content: false, cancelItem: false }],
    ['cancelled', true, { content: false, cancelItem: false }],
  ];

  it.each(cases)('%s plan, approver=%s', (status, approver, expected) => {
    const flags = planActions(status, writer, approver);
    expect({ content: flags.canEditContent, cancelItem: flags.canCancelItem }).toEqual(expected);
  });

  it('gives a reader nothing', () => {
    const flags = planActions('accepted', () => false, true);
    expect(flags.canEditContent || flags.canCancelItem).toBe(false);
  });
});
