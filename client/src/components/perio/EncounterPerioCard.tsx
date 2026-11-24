import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Stethoscope } from 'lucide-react';
import * as perioApi from '../../api/perio';
import { isApiError } from '../../api/client';
import { RecordListItem, Alert, Badge, Button, Card } from '../ui';
import { dateLocale } from '../../utils/date';

export interface EncounterPerioCardProps {
  encounter: { id: string; patient: { id: string } };
  /** *New exam* — shown when given (an open visit and perio_chart:write); the page links the exam to the visit. */
  onNew?: () => void;
  starting?: boolean;
  /** The exams linked to this visit, for the visit summary (FR-028). */
  onLinkedChange?: (exams: perioApi.PerioExamRow[]) => void;
}

const newestFirst = (a: perioApi.PerioExamRow, b: perioApi.PerioExamRow) =>
  (b.exam_date + (b.completed_at ?? '')).localeCompare(a.exam_date + (a.completed_at ?? ''));

/**
 * 021 contracts/ui.md §5 (FR-027; MVP v1.16 §9 rule 16): the periodontal card of the visit's *Chart* step — the exams
 * linked to this visit and the patient's last completed exam (outside this visit) with its summary, *New exam* and
 * *Open*. One read of the patient's exam list (it already carries `encounter_id`), filtered here.
 */
export function EncounterPerioCard({ encounter, onNew, starting = false, onLinkedChange }: EncounterPerioCardProps) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [rows, setRows] = useState<perioApi.PerioExamRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const arabic = i18n.language.startsWith('ar');
  const patientId = encounter.patient.id;

  useEffect(() => {
    let live = true;
    perioApi
      .list(patientId)
      .then((items) => {
        if (!live) return;
        setRows(items);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!live) return;
        setRows([]);
        setError(isApiError(err) ? err.message : i18n.t('errors.unexpected'));
      });
    return () => {
      live = false;
    };
    // Keyed on the patient only: a language switch must not reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patientId]);

  const linked = (rows ?? []).filter((row) => row.encounter_id === encounter.id).sort(newestFirst);
  const last = (rows ?? []).filter((row) => row.status === 'completed' && row.encounter_id !== encounter.id).sort(newestFirst)[0] ?? null;

  useEffect(() => {
    if (rows) onLinkedChange?.(linked);
    // Reported when the list arrives; `linked` is derived from it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows]);

  const dateFmt = (date: string) => new Date(`${date.slice(0, 10)}T00:00:00`).toLocaleDateString(dateLocale(i18n.language));
  const open = (id: string) => navigate(`/patients/${patientId}/perio/${id}`);

  const examRow = (row: perioApi.PerioExamRow) => (
    <RecordListItem key={row.id} data-exam={row.id} className="flex flex-wrap items-center justify-between gap-ds-3 rounded-md border border-border p-ds-3">
      <div>
        <p className="font-medium text-text">{dateFmt(row.exam_date)}</p>
        <p className="text-sm text-text-secondary">{arabic && row.examiner.name_ar ? row.examiner.name_ar : row.examiner.name}</p>
      </div>
      <div className="flex flex-wrap items-center gap-ds-3 text-sm text-text-secondary">
        {row.summary && (
          <>
            <span>
              {t('perio.section.bop')} <span className="tabular-nums" dir="ltr">{row.summary.bop_pct == null ? '—' : `${row.summary.bop_pct.toFixed(1)}%`}</span>
            </span>
            <span>
              {t('perio.section.sites4')}: <span className="tabular-nums" dir="ltr">{row.summary.sites_ge4}</span>
            </span>
          </>
        )}
        <Badge variant={row.status === 'completed' ? 'success' : 'warning'}>{t(`perio.exam.status.${row.status}`)}</Badge>
        <Button data-row-details variant="secondary" size="sm" onClick={() => open(row.id)}>
          {t('perio.section.open')}
        </Button>
      </div>
    </RecordListItem>
  );

  return (
    <Card
      data-testid="encounter-perio-card"
      title={t('perio.visit.title')}
      actions={
        onNew && (
          <Button variant="secondary" size="sm" isLoading={starting} onClick={onNew}>
            <Stethoscope className="h-4 w-4" aria-hidden="true" />
            {t('perio.exam.new')}
          </Button>
        )
      }
    >
      <div className="space-y-ds-4">
        {error && <Alert variant="error">{error}</Alert>}
        {rows === null ? (
          <p className="text-md text-text-secondary">{t('common.loading')}</p>
        ) : (
          <>
            <section data-testid="perio-linked" aria-label={t('perio.visit.linked')} className="space-y-ds-2">
              <h3 className="text-sm font-semibold text-text-secondary">{t('perio.visit.linked')}</h3>
              {linked.length === 0 ? <p className="text-md text-text-secondary">{t('perio.visit.none_linked')}</p> : <ul className="space-y-ds-2">{linked.map(examRow)}</ul>}
            </section>
            <section data-testid="perio-last" aria-label={t('perio.visit.last')} className="space-y-ds-2">
              <h3 className="text-sm font-semibold text-text-secondary">{t('perio.visit.last')}</h3>
              {last ? <ul className="space-y-ds-2">{examRow(last)}</ul> : <p className="text-md text-text-secondary">{t('perio.visit.none_completed')}</p>}
            </section>
          </>
        )}
      </div>
    </Card>
  );
}

export default EncounterPerioCard;
