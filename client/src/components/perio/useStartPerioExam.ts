import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import * as perioApi from '../../api/perio';
import { isApiError } from '../../api/client';
import { usePermissions } from '../../hooks/usePermissions';

/**
 * Spec §10 P1 (019): starting a periodontal exam — a provider is the examiner, anyone else names one first. Shared
 * by the hub's Periodontal tab and its header action (021). The caller renders `ExaminerDialog` with
 * `examinerOpen`, `creating` and `error`.
 */
export const useStartPerioExam = (patientId: string) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { isProvider } = usePermissions();
  const [examinerOpen, setExaminerOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  /** *New exam*: straight in for a provider, the examiner dialog for anyone else. */
  const begin = () => (isProvider ? void start() : setExaminerOpen(true));

  return { begin, start, creating, error, setError, examinerOpen, closeExaminer: () => setExaminerOpen(false) };
};

export default useStartPerioExam;
