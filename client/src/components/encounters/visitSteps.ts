import type { Diagnosis, EncounterDetail } from '../../api/encounters';
import type { Tooth } from '../../api/dental';
import type { PlanSummary } from '../../api/treatment-plans';

export type StepId = 'complaint' | 'findings' | 'chart' | 'procedures' | 'plan' | 'summary';

export const STEP_ORDER: readonly StepId[] = ['complaint', 'findings', 'chart', 'procedures', 'plan', 'summary'];

export interface VisitStepsInput {
  encounter: Pick<EncounterDetail, 'id' | 'status' | 'chief_complaint' | 'clinical_notes' | 'procedures'>;
  findings: readonly Pick<Diagnosis, 'id'>[];
  teeth: readonly Pick<Tooth, 'conditions'>[];
  plans: readonly Pick<PlanSummary, 'encounter_id'>[];
  /** *Mark chart reviewed* — page session state, not stored. */
  reviewed: boolean;
  canSee: { chart: boolean; plan: boolean };
}

/**
 * 018 research R5 (FR-005): which steps of the visit carry a completion mark. Reads saved values only — a draft
 * typed into a textbox does not count — and never blocks anything. Steps the user cannot see are left out.
 */
export function visitSteps({ encounter, findings, teeth, plans, reviewed, canSee }: VisitStepsInput): { id: StepId; done: boolean }[] {
  const active = encounter.procedures.filter((p) => p.status !== 'cancelled');
  const done: Record<StepId, boolean> = {
    complaint: !!encounter.chief_complaint?.trim() || !!encounter.clinical_notes?.trim(),
    findings: findings.length > 0,
    chart:
      reviewed ||
      active.some((p) => p.tooth_number !== null) ||
      teeth.some((tooth) => tooth.conditions.some((c) => c.encounter_id === encounter.id)),
    procedures: active.length > 0,
    plan: plans.some((p) => p.encounter_id === encounter.id) || active.some((p) => p.planned_procedure_id !== null),
    summary: encounter.status === 'completed',
  };
  return STEP_ORDER.filter((id) => (id === 'chart' ? canSee.chart : id === 'plan' ? canSee.plan : true)).map((id) => ({ id, done: done[id] }));
}
