import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { GitCompare, Plus, Stethoscope } from 'lucide-react';
import * as perioApi from '../../api/perio';
import { isApiError } from '../../api/client';
import { usePermissions } from '../../hooks/usePermissions';
import { Alert, Badge, Button, DetailCard, EmptyState } from '../ui';
import { ExaminerDialog } from './ExaminerDialog';

/** 019 contracts/ui.md §5: the patient profile's periodontal exams — newest first, with *New exam* and *Compare*. */
export function PatientPerioSection({ patientId }: { patientId: string }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { can, isProvider } = usePermissions();
  const [examinerOpen, setExaminerOpen] = useState(false);
  const [items, setItems] = useState<perioApi.PerioExamRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const arabic = i18n.language.startsWith('ar');

  const load = useCallback(() => {
    perioApi
      .list(patientId)
      .then(setItems)
      .catch((err: unknown) => setError(isApiError(err) ? err.message : null));
  }, [patientId]);

  useEffect(() => {
    load();
  }, [load]);

  // A provider is the examiner; anyone else names one (spec P1).
  const start = async (examinerId?: string) => {
    setCreating(true);
    setError(null);
    try {
      const exam = await perioApi.create(patientId, examinerId ? { examiner_id: examinerId } : {});
      navigate(`/patients/${patientId}/perio/${exam.id}`);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
      setCreating(false);
    }
  };

  const sorted = [...items].sort((a, b) => b.exam_date.localeCompare(a.exam_date));
  const completed = items.filter((exam) => exam.status === 'completed').length;
  const dateFmt = (date: string) => new Date(`${date}T00:00:00`).toLocaleDateString(arabic ? 'ar-SA' : 'en-GB');

  return (
    <DetailCard
      title={t('perio.section.title')}
      actions={
        <div className="flex flex-wrap gap-ds-2">
          <Button variant="ghost" size="sm" disabled={completed < 2} onClick={() => navigate(`/patients/${patientId}/perio/compare`)}>
            <GitCompare className="h-4 w-4" aria-hidden="true" />
            {t('perio.section.compare')}
          </Button>
          {can('perio_chart', 'write') && (
            <Button variant="secondary" size="sm" isLoading={creating} onClick={() => (isProvider ? void start() : setExaminerOpen(true))}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              {t('perio.section.new')}
            </Button>
          )}
        </div>
      }
    >
      <div className="space-y-ds-3 md:col-span-2">
        {error && <Alert variant="error" onDismiss={() => setError(null)}>{error}</Alert>}
        {sorted.length === 0 ? (
          <EmptyState icon={<Stethoscope />} title={t('perio.section.empty')} className="py-ds-4" />
        ) : (
          sorted.map((exam) => (
            <div key={exam.id} data-exam={exam.id} className="flex flex-wrap items-center justify-between gap-ds-3 rounded-md border border-border p-ds-3">
              <div>
                <p className="font-medium text-text">{dateFmt(exam.exam_date)}</p>
                <p className="text-sm text-text-secondary">{arabic && exam.examiner.name_ar ? exam.examiner.name_ar : exam.examiner.name}</p>
              </div>
              <div className="flex flex-wrap items-center gap-ds-3 text-sm text-text-secondary">
                {exam.summary && (
                  <>
                    <span>
                      {t('perio.section.bop')} <span className="tabular-nums" dir="ltr">{exam.summary.bop_pct == null ? '—' : `${exam.summary.bop_pct.toFixed(1)}%`}</span>
                    </span>
                    <span>
                      {t('perio.section.sites4')}: <span className="tabular-nums" dir="ltr">{exam.summary.sites_ge4}</span>
                    </span>
                  </>
                )}
                <Badge variant={exam.status === 'completed' ? 'success' : 'warning'}>{t(`perio.exam.status.${exam.status}`)}</Badge>
                <Button variant="secondary" size="sm" onClick={() => navigate(`/patients/${patientId}/perio/${exam.id}`)}>
                  {t('perio.section.open')}
                </Button>
              </div>
            </div>
          ))
        )}
      </div>
      <ExaminerDialog open={examinerOpen} busy={creating} error={examinerOpen ? error : null} onClose={() => setExaminerOpen(false)} onStart={(id) => void start(id)} />
    </DetailCard>
  );
}

export default PatientPerioSection;
