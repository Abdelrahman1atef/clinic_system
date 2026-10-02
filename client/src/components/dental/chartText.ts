import type { TFunction } from 'i18next';
import type { DentalMaterial, DentalProcedureKind, Tooth, ToothCondition } from '../../api/dental';
import type { PlannedWork, ToothWork } from './work';
import { TOOTH_SURFACES } from './teeth';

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
