import * as dentalApi from '../../../api/dental';
import type { Diagnosis } from '../../../api/encounters';
import { localToday } from '../../../utils/date';
import { defaultChartType } from '../../dental/teeth';

/** What a finding's catalogue entry maps to on the chart (spec §9 v1.10, §10 rule 13): one condition or one status. */
export type ChartAction = { kind: 'condition'; condition: dentalApi.ToothConditionType } | { kind: 'status'; status: dentalApi.ToothStatus };

export const chartActionOf = (finding: Pick<Diagnosis, 'catalog_item'>): ChartAction | null => {
  const mapping = finding.catalog_item;
  if (mapping?.dental_condition) return { kind: 'condition', condition: mapping.dental_condition };
  if (mapping?.tooth_status) return { kind: 'status', status: mapping.tooth_status };
  return null;
};

/** Some of the finding's teeth are not on the patient's chart (e.g. the chart is child-type). Nothing is sent. */
export class TeethNotOnChartError extends Error {
  readonly missing: number[];
  constructor(missing: number[]) {
    super('teeth_not_on_chart');
    this.name = 'TeethNotOnChartError';
    this.missing = missing;
  }
}

export interface AddToChartContext {
  patientId: string;
  patientDateOfBirth: string | null;
  encounterId: string;
}

/**
 * 017 research R9: pushes a mapped finding onto the dental chart with the existing audited bulk endpoints. The chart
 * is created (by the patient's age) when there is none; a condition is linked to the visit. All-or-nothing: when a
 * tooth is missing from the chart, nothing is sent and `TeethNotOnChartError` names the missing ones.
 */
export const addToChart = async (finding: Pick<Diagnosis, 'tooth_numbers' | 'severity' | 'catalog_item'>, ctx: AddToChartContext): Promise<{ added: number; skipped: number }> => {
  const action = chartActionOf(finding);
  if (!action || finding.tooth_numbers.length === 0) return { added: 0, skipped: 0 };

  const chart =
    (await dentalApi.getChart(ctx.patientId)) ??
    (await dentalApi.initChart(ctx.patientId, { chart_type: defaultChartType(ctx.patientDateOfBirth, localToday()), encounter_id: ctx.encounterId }));
  const teeth = await dentalApi.listTeeth(chart.id);
  const idOf = new Map(teeth.map((tooth) => [tooth.tooth_number, tooth.id]));
  const missing = finding.tooth_numbers.filter((n) => !idOf.has(n));
  if (missing.length) throw new TeethNotOnChartError(missing);

  const tooth_ids = finding.tooth_numbers.map((n) => idOf.get(n) as string);
  if (action.kind === 'condition') {
    // Pressing the button twice (or after a reload) must not stack the same condition: a tooth that already has it
    // active is left alone.
    const already = new Set(
      teeth.filter((tooth) => tooth.conditions?.some((c) => c.condition === action.condition && c.status === 'active')).map((tooth) => tooth.id),
    );
    const pending = tooth_ids.filter((id) => !already.has(id));
    if (pending.length > 0) {
      await dentalApi.addConditionsBulk(chart.id, {
        tooth_ids: pending,
        condition: action.condition,
        severity: finding.severity ?? 'moderate',
        encounter_id: ctx.encounterId,
      });
    }
    return { added: pending.length, skipped: tooth_ids.length - pending.length };
  }
  const { updated } = await dentalApi.setStatusBulk(chart.id, tooth_ids, action.status, ctx.encounterId);
  return { added: updated.length, skipped: tooth_ids.length - updated.length };
};
