import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { History } from 'lucide-react';
import * as encountersApi from '../../api/encounters';
import { hubPath } from '../patients/hub/hubTabs';
import { Badge, Button, Card, EmptyState, Skeleton, type BadgeVariant } from '../ui';
import { dateLocale } from '../../utils/date';

const STATUS_VARIANT: Record<encountersApi.EncounterStatus, BadgeVariant> = { in_progress: 'info', completed: 'success', cancelled: 'danger' };
const SHOWN = 5;
/** 037 (MVP v1.33 §9 rule 16, owner decision D1): the list starts folded to the two most recent visits. */
const FOLDED = 2;

/**
 * Reception walk 2026-10-19: the patient's earlier visits right under the patient and visit cards — date, provider,
 * complaint, how many findings and services — each opening that visit; *All visits* opens the patient file's Visits tab.
 * Applies the reader's own scope, as the Visits list does.
 */
export function PatientVisitHistory({ patientId, currentId }: { patientId: string; currentId: string }) {
  const { t, i18n } = useTranslation();
  const [items, setItems] = useState<encountersApi.EncounterListItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const dateFmt = (iso: string) => new Date(iso).toLocaleDateString(dateLocale(i18n.language), { timeZone: 'UTC' });

  useEffect(() => {
    let cancelled = false;
    encountersApi
      .list({ patient_id: patientId, take: SHOWN + 1 })
      .then((res) => {
        if (!cancelled) setItems(res.items.filter((item) => item.id !== currentId).slice(0, SHOWN));
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [patientId, currentId]);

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
      ) : failed ? (
        <p className="text-sm text-text-secondary">{t('encounter.history.failed')}</p>
      ) : items!.length === 0 ? (
        <EmptyState icon={<History />} title={t('encounter.history.none')} className="py-ds-3" />
      ) : (
        <>
        <ul className="divide-y divide-border">
          {(expanded ? items! : items!.slice(0, FOLDED)).map((item) => (
            <li key={item.id}>
              <Link to={`/encounters/${item.id}`} className="flex flex-wrap items-center gap-x-ds-3 gap-y-ds-1 py-ds-2 text-md text-text hover:bg-surface-subtle">
                <span className="tabular-nums text-text-secondary" dir="ltr">{dateFmt(item.encounter_date)}</span>
                <span className="font-medium">{`${item.provider.first_name} ${item.provider.last_name}`}</span>
                <span className="min-w-0 flex-1 truncate text-text-secondary">{item.chief_complaint ?? t('encounter.history.no_complaint')}</span>
                <span className="text-sm text-text-secondary">{t('encounter.history.counts', { findings: item.counts.diagnoses, services: item.counts.procedures })}</span>
                <Badge variant={STATUS_VARIANT[item.status]}>{t(`encounters.statuses.${item.status}`)}</Badge>
              </Link>
            </li>
          ))}
        </ul>
        {!expanded && items!.length > FOLDED && (
          <Button variant="ghost" size="sm" className="mt-ds-2" onClick={() => setExpanded(true)}>
            {t('encounter.history.show_more', { count: items!.length - FOLDED })}
          </Button>
        )}
        </>
      )}
    </Card>
  );
}
