import { describe, it, expect } from 'vitest';
import { visitSteps, type VisitStepsInput } from '../../../components/encounters/visitSteps';

const base = (over: Partial<VisitStepsInput> = {}): VisitStepsInput => ({
  encounter: { id: 'e1', status: 'in_progress', chief_complaint: null, clinical_notes: null, procedures: [] },
  findings: [],
  teeth: [],
  plans: [],
  reviewed: false,
  canSee: { chart: true, plan: true },
  ...over,
});
const proc = (over: Record<string, unknown> = {}) => ({ id: 'p', status: 'completed', tooth_number: null, planned_procedure_id: null, ...over }) as never;
const done = (input: VisitStepsInput) => Object.fromEntries(visitSteps(input).map((s) => [s.id, s.done]));

describe('visitSteps', () => {
  it('lists the five steps in order, none done on a fresh visit (051: complaint and findings are one Diagnosis step)', () => {
    const steps = visitSteps(base());
    expect(steps.map((s) => s.id)).toEqual(['diagnosis', 'chart', 'procedures', 'plan', 'summary']);
    expect(steps.every((s) => !s.done)).toBe(true);
  });

  it('diagnosis (051, MVP v1.49 §9 rule 16): marked by a finding of kind diagnosis — not by a complaint, notes or a symptom', () => {
    expect(done(base({ findings: [{ id: 'f', kind: 'diagnosis' }] })).diagnosis).toBe(true);
    expect(done(base({ findings: [{ id: 's', kind: 'symptom' }, { id: 'c', kind: 'chronic_condition' }] })).diagnosis).toBe(false);
    expect(done(base({ encounter: { ...base().encounter, chief_complaint: 'Pain', clinical_notes: 'Notes' } })).diagnosis).toBe(false);
  });

  it('chart: a condition added in this visit, a tooth procedure, or reviewed', () => {
    const cond = (encounter_id: string | null) => ({ conditions: [{ encounter_id }] }) as never;
    expect(done(base({ teeth: [cond('e1')] })).chart).toBe(true);
    expect(done(base({ teeth: [cond('other'), cond(null)] })).chart).toBe(false);
    expect(done(base({ encounter: { ...base().encounter, procedures: [proc({ tooth_number: 14 })] } })).chart).toBe(true);
    expect(done(base({ encounter: { ...base().encounter, procedures: [proc({ tooth_number: 14, status: 'cancelled' })] } })).chart).toBe(false);
    expect(done(base({ reviewed: true })).chart).toBe(true);
  });

  it('procedures: cancelled ones do not count', () => {
    expect(done(base({ encounter: { ...base().encounter, procedures: [proc()] } })).procedures).toBe(true);
    expect(done(base({ encounter: { ...base().encounter, procedures: [proc({ status: 'cancelled' })] } })).procedures).toBe(false);
  });

  it('plan: a plan created in this visit, or a procedure that completes a planned item', () => {
    expect(done(base({ plans: [{ encounter_id: 'e1' }] })).plan).toBe(true);
    expect(done(base({ plans: [{ encounter_id: 'x' }, { encounter_id: null }] })).plan).toBe(false);
    expect(done(base({ encounter: { ...base().encounter, procedures: [proc({ planned_procedure_id: 'pp' })] } })).plan).toBe(true);
  });

  it('summary: only when the visit is completed', () => {
    expect(done(base({ encounter: { ...base().encounter, status: 'completed' } })).summary).toBe(true);
    expect(done(base()).summary).toBe(false);
  });

  it('drops chart and plan when the user cannot see them', () => {
    const ids = visitSteps(base({ canSee: { chart: false, plan: false } })).map((s) => s.id);
    expect(ids).toEqual(['diagnosis', 'procedures', 'summary']);
  });
});
