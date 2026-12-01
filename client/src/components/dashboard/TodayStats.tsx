import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as appointmentsApi from '../../api/appointments';
import { usePermissions } from '../../hooks/usePermissions';
import { Alert, Button, Card, Skeleton, cn } from '../ui';

/** The figures in reading order (MVP v1.16 §8 rule 19; 039 — v1.35 rule 22: *Awaiting payment* before *Waiting*). */
const FIGURES: readonly (keyof appointmentsApi.TodayStats)[] = ['booked', 'awaiting_payment', 'waiting', 'in_chair', 'done', 'no_show', 'new_consultations', 'follow_ups'];

const PRIORITY_FIGURES = ['awaiting_payment', 'waiting', 'in_chair'] as const;
const OTHER_FIGURES = FIGURES.filter((key) => !PRIORITY_FIGURES.some((priority) => priority === key));

export interface TodayStatsProps {
  /** The board's day (`YYYY-MM-DD`). */
  date: string;
  /**
   * Changes whenever the waiting list loaded (its last refresh) — the figures reload with it, so both always describe
   * the same appointments. `null` while the list's first load is still on its way.
   */
  reloadKey: unknown;
  compact?: boolean;
}

/**
 * 021 US16 (FR-105; research R37): today's figures — booked, waiting, in chair, done, no-show, new consultations and
 * follow-ups — from `GET /appointments/today/stats`: a doctor's own patients, the branch for everyone else (the server
 * applies the scope; the title says which). The last figures stay on screen when a reload fails.
 */
export function TodayStats({ date, reloadKey, compact = false }: TodayStatsProps) {
  const { t } = useTranslation();
  const { canFully } = usePermissions();
  const [stats, setStats] = useState<appointmentsApi.TodayStats | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (reloadKey === null) return;
    let cancelled = false;
    appointmentsApi
      .todayStats({ date })
      .then((next) => {
        if (cancelled) return;
        setStats(next);
        setFailed(false);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [date, reloadKey]);

  const title = t(canFully('appointments', 'read') ? 'dashboard.stats.title_branch' : 'dashboard.stats.title_own');

  return (
    <Card title={title} aria-label={title} className="min-w-0">
      {failed && (
        <Alert variant="warning" className="mb-ds-3">
          {t('dashboard.stats.load_failed')}
        </Alert>
      )}
      {stats ? (
        <>
          <dl className={cn('grid gap-ds-2', compact ? 'grid-cols-3' : 'grid-cols-2 sm:grid-cols-4 xl:grid-cols-8')}>
            {(compact ? [...PRIORITY_FIGURES, ...(expanded ? OTHER_FIGURES : [])] : FIGURES).map((key) => (
              <div key={key} className={cn('min-w-0 rounded-sm border border-border bg-surface-subtle px-ds-3 py-ds-2', key === 'booked' && 'bg-table-header')}>
                <dt className={cn('text-sm text-text-secondary', !compact && 'truncate')}>{t(`dashboard.stats.${key}`)}</dt>
                <dd className="text-h3 tabular-nums text-text">{stats[key] ?? 0}</dd>
              </div>
            ))}
          </dl>
          {compact && (
            <Button variant="ghost" size="sm" className="mt-ds-2" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
              {t(expanded ? 'dashboard.stats.fewer_figures' : 'dashboard.stats.more_figures')}
            </Button>
          )}
        </>
      ) : (
        !failed && (
          <div className="space-y-ds-2">
            <span className="sr-only">{t('common.loading')}</span>
            <Skeleton variant="block" />
          </div>
        )
      )}
    </Card>
  );
}

export default TodayStats;
