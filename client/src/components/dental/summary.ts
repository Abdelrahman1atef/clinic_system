import type { Tooth, ToothConditionType } from '../../api/dental';
import { CONDITION_TYPE_ORDER } from './teeth';

/** Whole-mouth counts shown above the tooth panel (FR-027, research R20). Counts teeth, not conditions. */
export interface ChartSummary {
  present: number;
  missing: number;
  implant: number;
  impacted_unerupted: number;
  teeth_with_open: number;
  by_type: { condition: ToothConditionType; teeth: number }[];
}

export const summarizeChart = (teeth: readonly Tooth[]): ChartSummary => {
  const byType = new Map<ToothConditionType, number>();
  let teethWithOpen = 0;
  for (const tooth of teeth) {
    const open = new Set(tooth.conditions.filter((c) => c.status !== 'treated').map((c) => c.condition));
    if (open.size > 0) teethWithOpen += 1;
    for (const type of open) byType.set(type, (byType.get(type) ?? 0) + 1);
  }
  const count = (...statuses: Tooth['status'][]) => teeth.filter((t) => statuses.includes(t.status)).length;
  return {
    present: count('present'),
    missing: count('missing'),
    implant: count('implant'),
    impacted_unerupted: count('impacted', 'unerupted'),
    teeth_with_open: teethWithOpen,
    by_type: [...byType.entries()]
      .map(([condition, n]) => ({ condition, teeth: n }))
      .sort((a, b) => b.teeth - a.teeth || CONDITION_TYPE_ORDER.indexOf(a.condition) - CONDITION_TYPE_ORDER.indexOf(b.condition)),
  };
};
