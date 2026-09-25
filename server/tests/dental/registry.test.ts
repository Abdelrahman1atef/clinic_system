import { findResource, ENTITY_TYPES } from '../../src/modules/audit/audit.registry';

/** Spec §17 registry entries for the dental routes (feature 010, T015). */
describe('dental audit registry', () => {
  it('resolves the dental route segments to their entity types', () => {
    expect(findResource('dental-chart')?.entityType).toBe('dental_chart');
    expect(findResource('dental-charts')?.entityType).toBe('dental_chart');
    expect(findResource('teeth')?.entityType).toBe('tooth_record');
    expect(findResource('conditions')?.entityType).toBe('tooth_condition');
    expect(findResource('tooth-conditions')?.entityType).toBe('tooth_condition');
  });

  it('includes tooth_procedure in ENTITY_TYPES even though it has no direct route (hook-only writes)', () => {
    expect(ENTITY_TYPES).toContain('tooth_procedure');
    expect(new Set(ENTITY_TYPES).size).toBe(ENTITY_TYPES.length);
  });

  /** 011 (T066) — treatment-plan entities registered for §17 auditing. */
  it('resolves the treatment-plan route segments to their entity types', () => {
    expect(findResource('treatment-plans')?.entityType).toBe('treatment_plan');
    expect(findResource('treatment-phases')?.entityType).toBe('treatment_phase');
    expect(findResource('planned-procedures')?.entityType).toBe('planned_procedure');
    expect(ENTITY_TYPES).toEqual(expect.arrayContaining(['treatment_plan', 'treatment_phase', 'planned_procedure']));
  });
});
