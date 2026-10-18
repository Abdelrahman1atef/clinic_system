import { useTranslation } from 'react-i18next';
import type { PerioHistoryExam } from '../../api/perio';
import { PERMANENT_TEETH, toothLabel, type LabelMode } from '../dental/teeth';
import { ARCH_TEETH, type Arch } from './layout';
import { Button, LIGHT_ISLAND, cn, lightIslandClassName } from '../ui';

export type DepthBand = 'none' | 'shallow' | 'moderate' | 'deep';

const bandOf = (depth: number | null): DepthBand => {
  if (depth == null) return 'none';
  if (depth >= 6) return 'deep';
  if (depth >= 5) return 'moderate';
  if (depth >= 4) return 'shallow';
  return 'none';
};

const BAND_CLASS: Record<DepthBand, string> = {
  none: 'bg-surface',
  shallow: 'bg-warning-bg',
  moderate: 'bg-warning',
  deep: 'bg-danger',
};

/** The worst (deepest) measured site of a tooth, null when nothing was measured or the tooth was skipped. */
const toothMaxPd = (tooth: PerioHistoryExam['teeth'][number]): number | null => {
  if (tooth.skipped) return null;
  const depths = tooth.sites.pd.filter((d): d is number => d != null);
  return depths.length ? Math.max(...depths) : null;
};

const toothBleeds = (tooth: PerioHistoryExam['teeth'][number]): boolean => !tooth.skipped && tooth.sites.bop.some(Boolean);

export interface PerioHeatmapProps {
  exams: readonly PerioHistoryExam[];
  labelMode: LabelMode;
  /** The exam index the time-lapse (or a click) is on; its column is outlined. */
  activeIndex?: number;
  onSelect?: (index: number) => void;
}

/**
 * 021 US12 (FR-083, research R23) — a heatmap of every tooth (its deepest site) across every completed exam,
 * with the consecutive-bleeding mark (2/3/4+ exams in a row) on the exam where the streak reaches it.
 */
export function PerioHeatmap({ exams, labelMode, activeIndex, onSelect }: PerioHeatmapProps) {
  const { t } = useTranslation();
  const teeth = (arch: Arch) => ARCH_TEETH[arch];

  const streakAt = (toothNumber: number, examIndex: number): number => {
    let streak = 0;
    for (let i = examIndex; i >= 0; i -= 1) {
      const tooth = exams[i].teeth.find((row) => row.tooth_number === toothNumber);
      if (!tooth || !toothBleeds(tooth)) break;
      streak += 1;
    }
    return streak;
  };

  if (exams.length === 0) return null;

  return (
    <div {...LIGHT_ISLAND} dir="ltr" data-testid="perio-heatmap" className={cn('overflow-x-auto', lightIslandClassName)}>
      <div role="grid" aria-label={t('perio.history.heatmap')} style={{ minWidth: `${120 + exams.length * 36}px` }}>
        {(['upper', 'lower'] as Arch[]).map((arch) => (
          <div key={arch} className="mb-ds-2">
            {teeth(arch).map((toothNumber) => (
              <div key={toothNumber} role="row" data-tooth={toothNumber} className="flex items-center gap-[2px]">
                <span className="w-10 shrink-0 text-end text-xs text-text-secondary">{toothLabel(PERMANENT_TEETH[toothNumber - 1], labelMode)}</span>
                {exams.map((exam, i) => {
                  const tooth = exam.teeth.find((row) => row.tooth_number === toothNumber);
                  const band = tooth ? bandOf(toothMaxPd(tooth)) : 'none';
                  const streak = tooth ? streakAt(toothNumber, i) : 0;
                  return (
                    <Button
                      key={exam.id}
                      variant="ghost"
                      iconOnly
                      data-cell={`${toothNumber}-${i}`}
                      data-band={band}
                      data-streak={streak >= 2 ? Math.min(streak, 4) : undefined}
                      aria-label={t('perio.history.heatmap_cell', { tooth: toothLabel(PERMANENT_TEETH[toothNumber - 1], labelMode), date: exam.exam_date, band: t(`perio.overview.band.${band}`) })}
                      onClick={() => onSelect?.(i)}
                      // Inline sizing beats the kit's fixed icon-button size (a strict grid of 192 small cells).
                      style={{ width: 36, height: 20, padding: 0 }}
                      className={cn('relative shrink-0 rounded-none border border-border text-[9px]', BAND_CLASS[band], activeIndex === i && 'ring-2 ring-accent')}
                    >
                      {streak >= 2 && <span className="absolute inset-0 flex items-center justify-center font-semibold text-danger-text">{Math.min(streak, 4)}</span>}
                    </Button>
                  );
                })}
              </div>
            ))}
          </div>
        ))}
        <div role="row" className="flex items-center gap-[2px]">
          <span className="w-10 shrink-0" />
          {exams.map((exam) => (
            <span key={exam.id} className="w-9 shrink-0 truncate text-center text-[9px] text-text-secondary">
              {exam.exam_date.slice(5)}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

export default PerioHeatmap;
