import type { DentalProcedureKind, Tooth, ToothConditionType } from '../../api/dental';
import { CONDITION_TYPE_ORDER } from './teeth';
import { COVERED_TEETH_KINDS } from './rules';
import { DENTAL_PROCEDURE_KINDS, DRAWN_KINDS, workOf } from './work';

/** Whole-mouth counts shown above the tooth panel (FR-027, research R20). Counts teeth, not conditions. */
export interface ChartSummary {
  present: number;
  missing: number;
  implant: number;
  impacted_unerupted: number;
  teeth_with_open: number;
  by_type: { condition: ToothConditionType; teeth: number }[];
  /** Amendment B (FR-038): teeth per drawn kind of existing work, with the drawing's missing-tooth rule. 021 US6
   * (FR-042): spanning work — a denture, an overdenture, a bar — counts once however many teeth it covers. */
  by_kind: { kind: DentalProcedureKind; teeth: number }[];
}

const DRAWN = new Set<DentalProcedureKind>(DRAWN_KINDS);
const SPANNING = new Set<string>(COVERED_TEETH_KINDS);

const countByKind = (teeth: readonly Tooth[]) => {
  const byKind = new Map<DentalProcedureKind, number>();
  const spanning = new Map<DentalProcedureKind, Set<string>>();
  for (const tooth of teeth) {
    // Without the covering entries: spanning work is listed on its own (lowest) tooth only.
    for (const kind of workOf(tooth).kinds) {
      if (!DRAWN.has(kind)) continue;
      if (SPANNING.has(kind)) {
        const ids = spanning.get(kind) ?? new Set<string>();
        for (const item of tooth.procedures.filter((p) => p.kind === kind)) ids.add(item.id);
        spanning.set(kind, ids);
      } else byKind.set(kind, (byKind.get(kind) ?? 0) + 1);
    }
  }
  for (const [kind, ids] of spanning) byKind.set(kind, ids.size);
  return [...byKind.entries()]
    .map(([kind, n]) => ({ kind, teeth: n }))
    .sort((a, b) => b.teeth - a.teeth || DENTAL_PROCEDURE_KINDS.indexOf(a.kind) - DENTAL_PROCEDURE_KINDS.indexOf(b.kind));
};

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
    by_kind: countByKind(teeth),
  };
};
