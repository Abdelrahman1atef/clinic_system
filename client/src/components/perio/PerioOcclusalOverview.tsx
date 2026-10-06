import { useTranslation } from 'react-i18next';
import type { PerioExamDetail, PerioTooth } from '../../api/perio';
import { cn } from '../ui';
import { PERMANENT_TEETH, toothLabel, type LabelMode } from '../dental/teeth';
import { ARCH_TEETH, type Arch } from './layout';

export interface PerioOcclusalOverviewProps {
  exam: PerioExamDetail;
  labelMode: LabelMode;
}

type Surface = 'B' | 'L' | 'M' | 'D';
type Band = 'none' | 'shallow' | 'moderate' | 'deep';

/** R20 — the four screen surfaces of a quick-recall tooth, each the worst of its site group. */
const SURFACE_SITES: Record<Surface, readonly ('mb' | 'b' | 'db' | 'ml' | 'l' | 'dl')[]> = {
  B: ['mb', 'b', 'db'],
  L: ['ml', 'l', 'dl'],
  M: ['mb', 'ml'],
  D: ['db', 'dl'],
};

const bandOf = (depth: number | null | undefined): Band => {
  if (depth == null) return 'none';
  if (depth >= 6) return 'deep';
  if (depth >= 5) return 'moderate';
  if (depth >= 4) return 'shallow';
  return 'none';
};

const BAND_CLASS: Record<Band, string> = {
  none: 'bg-surface',
  shallow: 'bg-warning-bg',
  moderate: 'bg-warning',
  deep: 'bg-danger',
};

const surfaceOf = (tooth: PerioTooth, surface: Surface): { band: Band; bleeding: boolean; plaque: boolean } => {
  let depth: number | null = null;
  let bleeding = false;
  let plaque = false;
  for (const code of SURFACE_SITES[surface]) {
    const site = tooth.sites[code];
    if (!site) continue;
    if (site.probing_depth != null && (depth == null || site.probing_depth > depth)) depth = site.probing_depth;
    if (site.bleeding) bleeding = true;
    if (site.plaque) plaque = true;
  }
  return { band: bandOf(depth), bleeding, plaque };
};

/**
 * Spec §10 FR-068 (021 US10, research R20): a quick recall view of the whole arch — each tooth's four screen
 * surfaces (B/L/M/D, the worst depth of their site group) coloured by depth band, with bleeding and plaque
 * marked; a skipped or missing tooth reads as empty.
 */
export function PerioOcclusalOverview({ exam, labelMode }: PerioOcclusalOverviewProps) {
  const { t } = useTranslation();
  const teeth = new Map(exam.teeth.map((tooth) => [tooth.tooth_number, tooth]));
  const label = (n: number) => toothLabel(PERMANENT_TEETH[n - 1], labelMode);

  const renderTooth = (n: number) => {
    const tooth = teeth.get(n);
    const skipped = !tooth || tooth.skipped;
    return (
      <div key={n} data-tooth={n} data-skipped={skipped || undefined} className="flex flex-col items-center gap-[2px]">
        <span className="text-[10px] font-semibold text-text-secondary">{label(n)}</span>
        <div
          className={cn('grid h-9 w-9 grid-cols-3 grid-rows-3 overflow-hidden rounded-sm border border-border', skipped && 'opacity-30')}
          role="img"
          aria-label={
            skipped
              ? t('perio.overview.tooth_skipped', { tooth: label(n) })
              : t('perio.overview.tooth', {
                  tooth: label(n),
                  b: t(`perio.overview.band.${surfaceOf(tooth, 'B').band}`),
                  l: t(`perio.overview.band.${surfaceOf(tooth, 'L').band}`),
                  m: t(`perio.overview.band.${surfaceOf(tooth, 'M').band}`),
                  d: t(`perio.overview.band.${surfaceOf(tooth, 'D').band}`),
                })
          }
        >
          {(['', 'B', '', 'M', '', 'D', '', 'L', ''] as const).map((surface, i) => {
            if (!surface) return <div key={i} className="bg-surface" />;
            const info = tooth && !skipped ? surfaceOf(tooth, surface as Surface) : { band: 'none' as Band, bleeding: false, plaque: false };
            return (
              <div
                key={i}
                data-surface={surface}
                data-band={info.band}
                data-bleeding={info.bleeding || undefined}
                data-plaque={info.plaque || undefined}
                className={cn('relative', !skipped && BAND_CLASS[info.band])}
              >
                {info.bleeding && <span className="absolute inset-0 m-auto h-1 w-1 rounded-full bg-danger" aria-hidden="true" />}
                {info.plaque && <span className="absolute end-0 top-0 h-1 w-1 rounded-full bg-accent" aria-hidden="true" />}
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <div dir="ltr" data-testid="perio-occlusal-overview" className="space-y-ds-4">
      {(['upper', 'lower'] as Arch[]).map((arch) => (
        <div key={arch} className="flex flex-wrap gap-ds-2">
          {ARCH_TEETH[arch].map(renderTooth)}
        </div>
      ))}
      <div className="flex flex-wrap gap-ds-3 text-xs text-text-secondary">
        {(['shallow', 'moderate', 'deep'] as const).map((band) => (
          <span key={band} className="inline-flex items-center gap-[4px]">
            <span className={cn('h-2.5 w-2.5 rounded-sm border border-border', BAND_CLASS[band])} aria-hidden="true" />
            {t(`perio.overview.band.${band}`)}
          </span>
        ))}
      </div>
    </div>
  );
}

export default PerioOcclusalOverview;
