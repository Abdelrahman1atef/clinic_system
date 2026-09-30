import { useTranslation } from 'react-i18next';
import { Activity, AlertTriangle, Droplets, Gauge, Move, Ruler, Scale, Stethoscope } from 'lucide-react';
import type { PerioSummaryFigures } from '../../api/perio';
import { Badge, StatCard, StatsGrid } from '../ui';

/** Spec §10 P6 (019 FR-010): the exam's summary figures — fixed once completed, "live" while it is a draft. */
export function PerioSummary({ summary }: { summary: PerioSummaryFigures | null }) {
  const { t } = useTranslation();
  const none = t('perio.summary.none');
  const decimal = (value: number | null | undefined, suffix = '') => (value == null ? none : `${value.toFixed(1)}${suffix}`);
  const figures = summary ?? {
    bop_pct: null, mean_pd: null, mean_cal: null, sites_ge4: 0, sites_ge6: 0, mobile_teeth: 0, furcation_teeth: 0, measured_teeth: 0, measured_sites: 0,
  };

  return (
    <section aria-label={t('perio.exam.summary')} data-testid="perio-summary" className="space-y-ds-3">
      {summary?.live && (
        <div>
          <Badge variant="info" data-live="true">{t('perio.exam.live')}</Badge>
        </div>
      )}
      <StatsGrid className="mb-0">
        <StatCard label={t('perio.summary.bop')} value={decimal(figures.bop_pct, '%')} icon={<Droplets />} iconVariant="amber" />
        <StatCard label={t('perio.summary.mean_pd')} value={decimal(figures.mean_pd, ' mm')} icon={<Ruler />} />
        <StatCard label={t('perio.summary.mean_cal')} value={decimal(figures.mean_cal, ' mm')} icon={<Gauge />} />
        <StatCard label={t('perio.summary.sites_ge4')} value={figures.sites_ge4} icon={<Activity />} iconVariant="amber" />
        <StatCard label={t('perio.summary.sites_ge6')} value={figures.sites_ge6} icon={<AlertTriangle />} iconVariant="amber" />
        <StatCard label={t('perio.summary.mobile')} value={figures.mobile_teeth} icon={<Move />} iconVariant="amber" />
        <StatCard label={t('perio.summary.furcation')} value={figures.furcation_teeth} icon={<Scale />} iconVariant="amber" />
        <StatCard label={t('perio.summary.measured')} value={figures.measured_teeth} icon={<Stethoscope />} iconVariant="green" hint={String(figures.measured_sites)} />
      </StatsGrid>
    </section>
  );
}

export default PerioSummary;
