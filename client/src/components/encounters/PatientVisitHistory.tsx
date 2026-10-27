import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { History } from 'lucide-react';
import * as encountersApi from '../../api/encounters';
import { hubPath } from '../patients/hub/hubTabs';
import { Badge, Button, Card, EmptyState, Skeleton, type BadgeVariant } from '../ui';
import { dateLocale } from '../../utils/date';
import { EditedMark } from './EditedMark';

const STATUS_VARIANT: Record<encountersApi.EncounterStatus, BadgeVariant> = { in_progress: 'info', completed: 'success', cancelled: 'danger' };
/** Owner 2026-10-23: every earlier visit, a page at a time (the 037 fold to two rows is gone — the list is its own section now). */
const PAGE = 20;

/**
 * Reception walk 2026-10-19: the patient's earlier visits — date, provider, complaint, how many findings and services —
 * each opening that visit; *All visits* opens the patient file's Visits tab. Owner 2026-10-23: a section of the visit's
 * button bar (*Earlier visits*) listing all of them, *Show more* fetching the next page. Applies the reader's own scope,
 * as the Visits list does; `onCount` reports how many earlier visits the reader may see (the button's count).
 */
export function PatientVisitHistory({ patientId, currentId, onCount }: { patientId: string; currentId: string; onCount?: (count: number) => void }) {
  const { t, i18n } = useTranslation();
  const [rows, setRows] = useState<encountersApi.EncounterListItem[] | null>(null);
  const [total, setTotal] = useState(0);
  const [failed, setFailed] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const dateFmt = (iso: string) => new Date(iso).toLocaleDateString(dateLocale(i18n.language), { timeZone: 'UTC' });

  useEffect(() => {
    let cancelled = false;
    setRows(null);
    setFailed(false);
    encountersApi
      .list({ patient_id: patientId, take: PAGE })
      .then((res) => {
        if (cancelled) return;
        setRows(res.items);
        setTotal(res.total);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [patientId]);

  const currentSeen = !!rows?.some((item) => item.id === currentId);
  const earlierCount = Math.max(0, total - (currentSeen ? 1 : 0));
  useEffect(() => {
    if (rows) onCount?.(earlierCount);
  }, [rows, earlierCount, onCount]);

  const loadMore = useCallback(async () => {
    if (!rows) return;
    setLoadingMore(true);
    try {
      const res = await encountersApi.list({ patient_id: patientId, skip: rows.length, take: PAGE });
      setRows([...rows, ...res.items.filter((item) => !rows.some((row) => row.id === item.id))]);
      setTotal(res.total);
    } catch {
      setFailed(true);
    } finally {
      setLoadingMore(false);
    }
  }, [rows, patientId]);

  const items = rows?.filter((item) => item.id !== currentId) ?? null;

  return (
    <Card
      title={t('encounter.history.title')}
      actions={
        <Link to={hubPath(patientId, 'visits')} className="text-sm font-semibold text-primary hover:underline">
          {t('encounter.history.all')}
        </Link>
      }
      data-testid="patient-visit-history"
    >
      {items === null && !failed ? (
        <Skeleton />
      ) : failed && !items?.length ? (
        <p className="text-sm text-text-secondary">{t('encounter.history.failed')}</p>
      ) : items!.length === 0 ? (
        <EmptyState icon={<History />} title={t('encounter.history.none')} className="py-ds-3" />
      ) : (
        <>
          <ul className="divide-y divide-border">
            {items!.map((item) => (
              <li key={item.id}>
                <Link to={`/encounters/${item.id}`} className="flex flex-wrap items-center gap-x-ds-3 gap-y-ds-1 py-ds-2 text-md text-text hover:bg-surface-subtle">
                  <span className="tabular-nums text-text-secondary" dir="ltr">{dateFmt(item.encounter_date)}</span>
                  <span className="font-medium">{`${item.provider.first_name} ${item.provider.last_name}`}</span>
                  <span className="min-w-0 flex-1 truncate text-text-secondary">{item.chief_complaint ?? t('encounter.history.no_complaint')}</span>
                  <span className="text-sm text-text-secondary">{t('encounter.history.counts', { findings: item.counts.diagnoses, services: item.counts.procedures })}</span>
                  <Badge variant={STATUS_VARIANT[item.status]}>{t(`encounters.statuses.${item.status}`)}</Badge>
                  <EditedMark at={item.reopened_at} by={item.reopened_by_user ? `${item.reopened_by_user.first_name} ${item.reopened_by_user.last_name}` : null} />
                </Link>
              </li>
            ))}
          </ul>
          {rows!.length < total && (
            <Button variant="ghost" size="sm" className="mt-ds-2" isLoading={loadingMore} onClick={() => void loadMore()}>
              {t('encounter.history.show_more', { count: total - rows!.length })}
            </Button>
          )}
        </>
      )}
    </Card>
  );
}
