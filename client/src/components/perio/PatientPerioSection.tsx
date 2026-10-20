import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { GitCompare, History, Plus, Stethoscope } from 'lucide-react';
import * as perioApi from '../../api/perio';
import { isApiError } from '../../api/client';
import { usePermissions } from '../../hooks/usePermissions';
import { Alert, Badge, Button, DetailCard, EmptyState } from '../ui';
import { ExaminerDialog } from './ExaminerDialog';
import { useStartPerioExam } from './useStartPerioExam';
import { NotInPlanNotice } from '../plan/NotInPlanNotice';
import { dateLocale } from '../../utils/date';

export interface PatientPerioSectionProps {
  patientId: string;
  /** 021 FR-011: false for an inactive or deceased patient — the server refuses a new exam for them. */
  allowNew?: boolean;
}

/** 019 contracts/ui.md §5: the patient's periodontal exams — newest first, with *New exam* and *Compare*. */
export function PatientPerioSection({ patientId, allowNew = true }: PatientPerioSectionProps) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { can } = usePermissions();
  const exam = useStartPerioExam(patientId);
  const [items, setItems] = useState<perioApi.PerioExamRow[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const arabic = i18n.language.startsWith('ar');
  const error = loadError ?? exam.error;

  const load = useCallback(() => {
    perioApi
      .list(patientId)
      .then(setItems)
      .catch((err: unknown) => setLoadError(isApiError(err) ? err.message : null));
  }, [patientId]);

  useEffect(() => {
    load();
  }, [load]);

  const sorted = [...items].sort((a, b) => b.exam_date.localeCompare(a.exam_date));
  const completed = items.filter((row) => row.status === 'completed').length;
  const dateFmt = (date: string) => new Date(`${date}T00:00:00`).toLocaleDateString(dateLocale(i18n.language));

  return (
    <DetailCard
      title={t('perio.section.title')}
      actions={
        <div className="flex flex-wrap gap-ds-2">
          <Button variant="ghost" size="sm" disabled={completed < 1} onClick={() => navigate(`/patients/${patientId}/perio/history`)}>
            <History className="h-4 w-4" aria-hidden="true" />
            {t('perio.history.title')}
          </Button>
          <Button variant="ghost" size="sm" disabled={completed < 2} onClick={() => navigate(`/patients/${patientId}/perio/compare`)}>
            <GitCompare className="h-4 w-4" aria-hidden="true" />
            {t('perio.section.compare')}
          </Button>
          {can('perio_chart', 'write') && allowNew && (
            <Button variant="secondary" size="sm" isLoading={exam.creating} onClick={exam.begin}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              {t('perio.section.new')}
            </Button>
          )}
        </div>
      }
    >
      <div className="space-y-ds-3 md:col-span-2">
        <NotInPlanNotice module="dental.perio" />
        {error && (
          <Alert
            variant="error"
            onDismiss={() => {
              setLoadError(null);
              exam.setError(null);
            }}
          >
            {error}
          </Alert>
        )}
        {sorted.length === 0 ? (
          <EmptyState icon={<Stethoscope />} title={t('perio.section.empty')} className="py-ds-4" />
        ) : (
          sorted.map((row) => (
            <div key={row.id} data-exam={row.id} className="flex flex-wrap items-center justify-between gap-ds-3 rounded-md border border-border p-ds-3">
              <div>
                <p className="font-medium text-text">{dateFmt(row.exam_date)}</p>
                <p className="text-sm text-text-secondary">
                  {arabic && row.examiner.name_ar ? row.examiner.name_ar : row.examiner.name}
                  {' · '}
                  {row.exam_type === 'custom' && row.exam_type_label ? row.exam_type_label : t(`perio.exam_type.${row.exam_type}`)}
                </p>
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
                <Button variant="secondary" size="sm" onClick={() => navigate(`/patients/${patientId}/perio/${row.id}`)}>
                  {t('perio.section.open')}
                </Button>
              </div>
            </div>
          ))
        )}
      </div>
      <ExaminerDialog open={exam.examinerOpen} busy={exam.creating} error={exam.examinerOpen ? exam.error : null} onClose={exam.closeExaminer} onStart={(id) => void exam.start(id)} />
    </DetailCard>
  );
}

export default PatientPerioSection;
