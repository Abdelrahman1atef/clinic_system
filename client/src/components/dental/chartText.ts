import type { TFunction } from 'i18next';
import type { DentalMaterial, DentalProcedureKind, Tooth, ToothCondition } from '../../api/dental';
import { DENTAL_PROCEDURE_KINDS, DRAWN_KINDS, workOf, type PlannedWork, type ToothWork } from './work';
import { CONDITION_TYPE_ORDER, TOOTH_SURFACES, readingOrderOf, toothLabelOf, type LabelMode } from './teeth';

/** The accessible name of a tooth — identical in every chart style (016 FR-015). */
export const toothAria = (label: string, status: Tooth['status'], t: TFunction): string =>
  t('dental.tooth_aria', { label, status: t(`dental.tooth_status.${status}`) });

type NamedCondition = Pick<ToothCondition, 'condition' | 'detail' | 'lesion_type' | 'secondary' | 'under_crown'>;

/**
 * 021 US5 (FR-035): a condition named in words with its detail — "Irreversible pulpitis", "Chronic apical abscess",
 * "Secondary caries", and a periapical lesion's type in brackets. A condition without detail keeps its type's name.
 */
export const conditionName = (c: NamedCondition, t: TFunction): string => {
  const type = t(`dental.condition_type.${c.condition}`);
  let name = type;
  if (c.detail) name = t(`dental.detail.named.${c.condition}.${c.detail}`, { defaultValue: `${type} (${t(`dental.detail.values.${c.detail}`)})` });
  else if (c.secondary && c.under_crown) name = t('dental.detail.caries_named.secondary_under_crown');
  else if (c.secondary) name = t('dental.detail.caries_named.secondary');
  else if (c.under_crown) name = t('dental.detail.caries_named.under_crown');
  return c.lesion_type ? t('dental.detail.with_lesion', { name, lesion: t(`dental.detail.lesion_in_name.${c.lesion_type}`) }) : name;
};

/** A condition's surfaces, each with its ICDAS and radiographic depth ("M ICDAS 2, O ICDAS 5 D2"); a whole-tooth caries
 * lists the surfaces that carry values. Empty for a whole-tooth condition without values. */
export const surfacesText = (c: Pick<ToothCondition, 'surfaces' | 'surface_details'>, t: TFunction): string => {
  const details = c.surface_details ?? {};
  const listed = c.surfaces.length > 0 ? c.surfaces : TOOTH_SURFACES.filter((s) => details[s] !== undefined);
  return listed
    .map((surface) => {
      const entry = details[surface];
      const values = [entry?.icdas != null ? t('dental.detail.icdas_value', { code: entry.icdas }) : null, entry?.radiographic_depth ?? null].filter(Boolean);
      return values.length > 0 ? t('dental.detail.surface_values', { surface, values: values.join(' ') }) : surface;
    })
    .join(', ');
};

/** The one-line text of a condition — its name and, in brackets, its surfaces with their values. */
export const conditionText = (c: NamedCondition & Pick<ToothCondition, 'surfaces' | 'surface_details'>, t: TFunction): string => {
  const surfaces = surfacesText(c, t);
  return surfaces ? `${conditionName(c, t)} (${surfaces})` : conditionName(c, t);
};

/**
 * 021 US6 (FR-038, FR-044): a kind of work named with its materials — "Crown (Zirconia)"; a medicated dressing reads
 * as a root canal in progress.
 */
export const workLabel = (kind: DentalProcedureKind, materials: readonly DentalMaterial[] | undefined, t: TFunction): string => {
  const name = kind === 'endo_dressing' ? t('dental.kind.in_progress') : t(`dental.procedure_kind.${kind}`);
  return materials && materials.length > 0 ? `${name} (${materials.map((m) => t(`dental.material.${m}`)).join(', ')})` : name;
};

/** A tooth's status, with the missing-tooth detail when there is one ("Missing — closed gap"). */
export const statusText = (tooth: Pick<Tooth, 'status' | 'missing_detail'>, t: TFunction): string =>
  tooth.status === 'missing' && tooth.missing_detail
    ? t('dental.missingDetail.with_status', { status: t('dental.tooth_status.missing'), detail: t(`dental.missingDetail.${tooth.missing_detail}`) })
    : t(`dental.tooth_status.${tooth.status}`);

type OrthoFields = Pick<Tooth, 'ortho_appliance' | 'ortho_drift' | 'ortho_vertical' | 'ortho_rotated'>;

/** 021 US7 (FR-047): a tooth's orthodontic markers in words — "Bracket", "Mesial drift", "Intrusion", "Rotated". */
export const orthoTexts = (tooth: OrthoFields, t: TFunction): string[] =>
  [
    tooth.ortho_appliance ? t(`dental.ortho.appliances.${tooth.ortho_appliance}`) : null,
    tooth.ortho_drift ? t(`dental.ortho.drifts.${tooth.ortho_drift}`) : null,
    tooth.ortho_vertical ? t(`dental.ortho.verticals.${tooth.ortho_vertical}`) : null,
    tooth.ortho_rotated ? t('dental.ortho.rotated') : null,
  ].filter((text): text is string => text !== null);

export interface TooltipInput {
  tooth: Pick<Tooth, 'status' | 'conditions' | 'missing_detail' | 'mobility_latest'> & Partial<OrthoFields>;
  label: string;
  work: Pick<ToothWork, 'kinds'> & Partial<Pick<ToothWork, 'materials'>>;
  planned: Pick<PlannedWork, 'kinds'>;
  docCount: number;
}

/** The hover/title text of a tooth: name, status, open conditions (with their detail), existing work (with materials)
 * and planned work, 021 US7 mobility and orthodontic markers, documents. */
export const toothTooltip = ({ tooth, label, work, planned, docCount }: TooltipInput, t: TFunction): string => {
  const openConditions = tooth.conditions.filter((c) => c.status !== 'treated').map((c) => conditionText(c, t));
  const workLabels = work.kinds.map((kind) => workLabel(kind, work.materials?.[kind], t));
  const plannedLabels =
    planned.kinds.length > 0 ? [t('dental.planned.tooltip', { kinds: planned.kinds.map((kind) => t(`dental.procedure_kind.${kind}`)).join(', ') })] : [];
  const mobility = tooth.status !== 'missing' && tooth.mobility_latest ? [t('dental.mobility.value', { value: tooth.mobility_latest.value })] : [];
  return [
    t('dental.tooth_panel.title', { label }),
    statusText(tooth, t),
    ...openConditions,
    ...workLabels,
    ...plannedLabels,
    ...mobility,
    ...(tooth.status !== 'missing' ? orthoTexts(tooth, t) : []),
    ...(docCount > 0 ? [t('dental.docs_count', { count: docCount })] : []),
  ].join(' · ');
};

// ---- 021 US8: the written summary of the mouth (FR-054, MVP v1.16 §10 rule 22) --------------------------------------

export type SummaryGrouping = 'jaw' | 'quadrant' | 'sextant';
/** Jaws, quadrants (patient's upper right, upper left, lower left, lower right) and sextants 1–6 (back, front, back). */
export type MouthGroup = 'upper' | 'lower' | 'ur' | 'ul' | 'll' | 'lr' | 's1' | 's2' | 's3' | 's4' | 's5' | 's6';

export const MOUTH_GROUPS: Readonly<Record<SummaryGrouping, readonly MouthGroup[]>> = {
  jaw: ['upper', 'lower'],
  quadrant: ['ur', 'ul', 'll', 'lr'],
  sextant: ['s1', 's2', 's3', 's4', 's5', 's6'],
};

/** The group of an FDI-coded tooth (primary teeth fold onto their quadrant): the front six are positions 1–3. */
const groupOf = (fdi: number, grouping: SummaryGrouping): MouthGroup => {
  const q = Math.floor(fdi / 10);
  const quadrant = q > 4 ? q - 4 : q;
  if (grouping === 'jaw') return quadrant <= 2 ? 'upper' : 'lower';
  if (grouping === 'quadrant') return (['ur', 'ul', 'll', 'lr'] as const)[quadrant - 1];
  const front = fdi % 10 <= 3;
  if (quadrant <= 2) return front ? 's2' : quadrant === 1 ? 's1' : 's3';
  return front ? 's5' : quadrant === 3 ? 's4' : 's6';
};

/** Statuses that are worth saying (present is the default), in this order, before the conditions and the work. */
const STATUS_ORDER: readonly Tooth['status'][] = ['missing', 'implant', 'impacted', 'unerupted'];
const DRAWN = new Set<DentalProcedureKind>(DRAWN_KINDS);

export interface MouthGroupText {
  group: MouthGroup;
  label: string;
  text: string;
}

/**
 * One line per group: what is missing or replaced, the open conditions by type and the existing work by kind, each with
 * its teeth in the chart's notation and reading order — or that nothing is recorded. Display only (rule 22).
 */
export const describeMouth = (teeth: readonly Tooth[], grouping: SummaryGrouping, t: TFunction, labelMode: LabelMode = 'universal'): MouthGroupText[] => {
  const entries = new Map<MouthGroup, Map<string, { rank: number; teeth: string[] }>>();
  const add = (group: MouthGroup, rank: number, name: string, tooth: number) => {
    const items = entries.get(group) ?? new Map<string, { rank: number; teeth: string[] }>();
    const item = items.get(name) ?? { rank, teeth: [] };
    const label = toothLabelOf(tooth, labelMode);
    if (!item.teeth.includes(label)) item.teeth.push(label);
    items.set(name, item);
    entries.set(group, items);
  };

  for (const tooth of readingOrderOf(teeth)) {
    const group = groupOf(tooth.fdi, grouping);
    const statusRank = STATUS_ORDER.indexOf(tooth.status);
    if (statusRank >= 0) add(group, statusRank, t(`dental.tooth_status.${tooth.status}`), tooth.tooth_number);
    if (tooth.status !== 'missing') {
      for (const type of new Set(tooth.conditions.filter((c) => c.status !== 'treated').map((c) => c.condition))) {
        add(group, 10 + CONDITION_TYPE_ORDER.indexOf(type), t(`dental.condition_type.${type}`), tooth.tooth_number);
      }
    }
    for (const kind of workOf(tooth).kinds) {
      if (!DRAWN.has(kind) || (kind === 'implant' && tooth.status === 'implant')) continue;
      add(group, 100 + DENTAL_PROCEDURE_KINDS.indexOf(kind), t(`dental.procedure_kind.${kind}`), tooth.tooth_number);
    }
  }

  const toothSeparator = t('dental.summaryText.tooth_separator');
  return MOUTH_GROUPS[grouping].map((group) => {
    const items = [...(entries.get(group)?.entries() ?? [])].sort((a, b) => a[1].rank - b[1].rank);
    const text = items.length
      ? items.map(([name, item]) => t('dental.summaryText.item', { name, teeth: item.teeth.join(toothSeparator) })).join(t('dental.summaryText.item_separator'))
      : t('dental.summaryText.nothing');
    return { group, label: t(`dental.summaryText.groups.${group}`), text };
  });
};
