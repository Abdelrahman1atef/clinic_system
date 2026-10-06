import { useTranslation } from 'react-i18next';
import type { DentalMaterial } from '../../api/dental';
import { cn } from '../ui';
import type { ChartStyle } from './chartView';
import type { DetailMark, OrthoMark } from './geometry';
import { DENTAL_MATERIALS } from './rules';
import { MATERIAL_SWATCH, type WorkMark } from './work';

/** 021 US5: the detail marks a style draws — the lesion shapes are root-level, so Basic never shows them. US6 adds the
 * failed restorations and the missing-tooth detail. */
const DETAIL_SWATCHES: { key: DetailMark; swatch: string; advancedOnly?: boolean }[] = [
  { key: 'caries_depth', swatch: 'h-3 w-3 rounded-sm bg-danger opacity-35' },
  { key: 'secondary_caries', swatch: 'h-3 w-3 rounded-sm border-2 border-danger' },
  { key: 'under_crown', swatch: 'h-1 w-4 rounded-full bg-danger' },
  { key: 'lesion_granuloma', swatch: 'h-3 w-3 rounded-full bg-danger opacity-60', advancedOnly: true },
  { key: 'lesion_cyst', swatch: 'h-3 w-3 rounded-full border-2 border-danger', advancedOnly: true },
  { key: 'lesion_abscess', swatch: 'h-3 w-3 rounded-sm rotate-45 bg-danger', advancedOnly: true },
  { key: 'leakage', swatch: 'h-3 w-3 rounded-full border-2 border-dashed border-danger' },
  { key: 'filling_defect', swatch: 'h-3 w-3 rounded-sm border-2 border-dashed border-danger' },
  { key: 'open_contact', swatch: 'h-3 w-1 border-x-2 border-danger' },
  { key: 'fresh_socket', swatch: 'h-3 w-3 rounded-full border-2 border-text-secondary bg-surface-subtle' },
  { key: 'closed_gap', swatch: 'h-1 w-4 rounded-full bg-text-secondary' },
  // 021 US7: chart mobility (both styles); peri-implant disease around the fixture is root-level (Advanced only).
  { key: 'mobility', swatch: 'h-3 w-3 rounded-sm border border-warning bg-warning-bg' },
  { key: 'gum_tint', swatch: 'h-2 w-3 rounded-sm bg-danger opacity-50', advancedOnly: true },
  { key: 'bone_loss', swatch: 'h-3 w-2 rounded-b-full bg-danger opacity-60', advancedOnly: true },
];

/** 021 US7: the orthodontic layer (MVP v1.16 §10 rule 18), listed only while the layer is on and draws them. */
const ORTHO_SWATCHES: { key: OrthoMark; swatch: string }[] = [
  { key: 'ortho_bracket', swatch: 'h-2 w-2 rounded-sm bg-text-secondary' },
  { key: 'ortho_band', swatch: 'h-2 w-3 rounded-sm border border-text-secondary bg-surface-subtle' },
  { key: 'ortho_drift', swatch: 'h-0.5 w-3 bg-text-secondary' },
  { key: 'ortho_vertical', swatch: 'h-3 w-0.5 bg-text-secondary' },
  { key: 'ortho_rotated', swatch: 'h-3 w-3 rounded-full border-2 border-text-secondary border-t-transparent' },
];

/** 021 US6: the v1.16 work drawings; the apicoectomy cut is root-level (Advanced only — Basic shows the generic marker). */
const WORK_SWATCHES: { key: WorkMark; swatch: string; advancedOnly?: boolean }[] = [
  { key: 'prep', swatch: 'h-2 w-2 rounded-sm border-2 border-accent bg-surface-subtle' },
  { key: 'endo_partial', swatch: 'h-2 w-2 rounded-full border-2 border-dashed border-accent' },
  { key: 'apicoectomy', swatch: 'h-0.5 w-3 bg-accent', advancedOnly: true },
  { key: 'abutment', swatch: 'h-2 w-2 rounded-full bg-text-secondary' },
  { key: 'locator', swatch: 'h-2 w-2 rounded-full border-2 border-text-secondary' },
  { key: 'bar', swatch: 'h-1 w-4 rounded-full bg-text-secondary' },
  { key: 'denture', swatch: 'h-2 w-4 rounded-sm border border-dashed border-accent bg-accent-soft' },
];

export interface ChartLegendProps {
  style: ChartStyle;
  showPlanned: boolean;
  showDocs: boolean;
  details?: ReadonlySet<DetailMark>;
  /** 021 US6: the v1.16 work marks the chart draws. */
  work?: ReadonlySet<WorkMark>;
  /** 021 US6: the materials the chart draws — each named with its colour. */
  materials?: ReadonlySet<DentalMaterial>;
  /** 021 US7: the orthodontic marks the chart draws (none while the layer is hidden). */
  ortho?: ReadonlySet<OrthoMark>;
  /** 021 US8: the Advanced style's anatomy layers that are on — healthy pulp, the bone level and the gum line. */
  anatomy?: readonly AnatomyMark[];
}

export type AnatomyMark = 'pulp' | 'bone' | 'gum';

const ANATOMY_SWATCHES: Record<AnatomyMark, string> = {
  pulp: 'h-3 w-1.5 rounded-full bg-pulp opacity-60',
  bone: 'h-2 w-4 rounded-sm bg-bone opacity-60',
  gum: 'h-0.5 w-4 rounded-full bg-gum',
};

/**
 * The legend under a chart. Basic keeps today's items in today's order; Advanced adds the root-level ones (016). The
 * condition-detail marks (021 US5), the v1.16 work and the materials (021 US6) are listed only when the chart draws them.
 */
export function ChartLegend({ style, showPlanned, showDocs, details, work, materials, ortho, anatomy }: ChartLegendProps) {
  const { t } = useTranslation();
  const items = [
    { key: 'active', swatch: 'h-3 w-3 rounded-sm bg-danger', label: t('dental.condition_status.active') },
    { key: 'monitoring', swatch: 'h-3 w-3 rounded-sm bg-warning', label: t('dental.condition_status.monitoring') },
    { key: 'procedure', swatch: 'h-3 w-3 rounded-full bg-primary', label: t('dental.legend.procedure') },
    { key: 'implant', swatch: 'h-3 w-3 rounded-sm border border-info bg-info-bg', label: t('dental.tooth_status.implant') },
    { key: 'missing', swatch: 'h-3 w-3 rounded-sm border border-dashed border-text-faint opacity-60', label: t('dental.tooth_status.missing') },
    { key: 'dashed', swatch: 'h-3 w-3 rounded-sm border-2 border-dashed border-text-faint', label: `${t('dental.tooth_status.impacted')} / ${t('dental.tooth_status.unerupted')}` },
    // Existing work (010 amendment B, contract odontogram-work.md).
    { key: 'restoration', swatch: 'h-3 w-3 rounded-sm bg-accent opacity-60', label: t('dental.legend.restoration') },
    { key: 'crown', swatch: 'h-3 w-3 rounded-full border-2 border-accent', label: t('dental.legend.crown') },
    { key: 'veneer', swatch: 'h-3 w-3 rounded-t-full border-t-2 border-accent', label: t('dental.legend.veneer') },
    { key: 'pulp', swatch: 'h-2 w-2 rounded-full border-2 border-accent', label: t('dental.legend.pulp') },
    { key: 'pontic', swatch: 'h-3 w-3 rounded-sm border border-accent bg-accent-soft', label: t('dental.legend.pontic') },
    { key: 'bridge', swatch: 'h-1 w-4 rounded-full bg-accent', label: t('dental.legend.bridge') },
    // 016 — root-level detail of the Advanced style (MVP §10 *Chart Styles*).
    ...(style === 'advanced'
      ? [
          { key: 'canal', swatch: 'h-3 w-1 rounded-sm bg-accent', label: t('dental.legend.canal') },
          { key: 'post', swatch: 'h-3 w-0.5 rounded-sm bg-text-secondary', label: t('dental.legend.post') },
          { key: 'implant_fixture', swatch: 'h-3 w-2 rounded-sm border border-info bg-info-bg', label: t('dental.legend.implant_fixture') },
          { key: 'apex_lesion', swatch: 'h-3 w-3 rounded-full bg-danger opacity-60', label: t('dental.legend.apex_lesion') },
          { key: 'retained_root', swatch: 'h-3 w-2 rounded-b-full border border-dashed border-text-faint bg-surface-subtle', label: t('dental.legend.retained_root') },
        ]
      : []),
    // 021 US6 — the v1.16 work (MVP v1.16 *drawing additions*).
    ...WORK_SWATCHES.filter((item) => work?.has(item.key) && (!item.advancedOnly || style === 'advanced')).map((item) => ({
      key: item.key,
      swatch: item.swatch,
      label: t(`dental.kind.legend.${item.key}`),
    })),
    // 021 US5 — condition detail (MVP v1.16 *drawing additions*).
    ...DETAIL_SWATCHES.filter((item) => details?.has(item.key) && (!item.advancedOnly || style === 'advanced')).map((item) => ({
      key: item.key,
      swatch: item.swatch,
      label: t(`dental.detail.legend.${item.key}`),
    })),
    // 021 US7 — the orthodontic layer.
    ...ORTHO_SWATCHES.filter((item) => ortho?.has(item.key)).map((item) => ({
      key: item.key,
      swatch: item.swatch,
      label: t(`dental.ortho.legend.${item.key}`),
    })),
    // 021 US8 — the anatomy layers (Advanced only).
    ...(style === 'advanced' ? (anatomy ?? []) : []).map((key) => ({ key: `anatomy-${key}`, swatch: ANATOMY_SWATCHES[key], label: t(`dental.anatomy.${key}`) })),
    // 021 US6 — material colours, in the order of the material list.
    ...DENTAL_MATERIALS.filter((material) => materials?.has(material)).map((material) => ({
      key: `material-${material}`,
      swatch: cn('h-3 w-3 rounded-sm', MATERIAL_SWATCH[material]),
      label: t(`dental.material.${material}`),
    })),
    // 011 US5 — the planned layer (contract odontogram-planned.md), shown only when the caller draws it.
    ...(showDocs ? [{ key: 'docs', swatch: 'h-3 w-2 rounded-sm border border-info bg-surface', label: t('dental.legend_docs') }] : []),
    ...(showPlanned ? [{ key: 'planned', swatch: 'h-3 w-3 rounded-sm border-2 border-dashed border-primary bg-primary-light', label: t('dental.legend.planned') }] : []),
  ];
  return (
    <ul className="flex flex-wrap justify-center gap-x-ds-4 gap-y-ds-1 text-sm text-text-secondary" aria-label={t('dental.legend.title')}>
      {items.map((item) => (
        <li key={item.key} className="flex items-center gap-ds-1" data-legend={item.key}>
          <span aria-hidden="true" className={cn('inline-block shrink-0', item.swatch)} />
          {item.label}
        </li>
      ))}
    </ul>
  );
}
