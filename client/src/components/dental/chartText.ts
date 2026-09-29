import type { TFunction } from 'i18next';
import type { Tooth } from '../../api/dental';
import type { PlannedWork, ToothWork } from './work';

/** The accessible name of a tooth — identical in every chart style (016 FR-015). */
export const toothAria = (label: string, status: Tooth['status'], t: TFunction): string =>
  t('dental.tooth_aria', { label, status: t(`dental.tooth_status.${status}`) });

export interface TooltipInput {
  tooth: Pick<Tooth, 'status' | 'conditions'>;
  label: string;
  work: Pick<ToothWork, 'kinds'>;
  planned: Pick<PlannedWork, 'kinds'>;
  docCount: number;
}

/** The hover/title text of a tooth: name, status, open conditions, existing and planned work, documents. */
export const toothTooltip = ({ tooth, label, work, planned, docCount }: TooltipInput, t: TFunction): string => {
  const openConditions = tooth.conditions
    .filter((c) => c.status !== 'treated')
    .map((c) => `${t(`dental.condition_type.${c.condition}`)}${c.surfaces.length ? ` (${c.surfaces.join(', ')})` : ''}`);
  const workLabels = work.kinds.map((kind) => t(`dental.procedure_kind.${kind}`));
  const plannedLabels =
    planned.kinds.length > 0 ? [t('dental.planned.tooltip', { kinds: planned.kinds.map((kind) => t(`dental.procedure_kind.${kind}`)).join(', ') })] : [];
  return [
    t('dental.tooth_panel.title', { label }),
    t(`dental.tooth_status.${tooth.status}`),
    ...openConditions,
    ...workLabels,
    ...plannedLabels,
    ...(docCount > 0 ? [t('dental.docs_count', { count: docCount })] : []),
  ].join(' · ');
};
