import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Upload } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { isApiError } from '../api/client';
import { exportErrorMessage } from '../utils/exportError';
import * as branchesApi from '../api/branches';
import * as patientImportsApi from '../api/patient-imports';
import { readImportFile, type ReadFileError } from '../components/patient-import/readFile';
import { downloadCsvTemplate, downloadXlsxTemplate } from '../components/patient-import/template';
import { PreviewTable } from '../components/patient-import/PreviewTable';
import { ImportHistory } from '../components/patient-import/ImportHistory';
import { UndoDialog } from '../components/patient-import/UndoDialog';
import { Alert, Button, Card, FilePicker, PageHeader, ProgressBar, Select, useToast } from '../components/ui';

const POLL_MS = 2000;

/** 026 US5 (contracts/ui.md *Patient import*): the whole flow — choose, preview, apply, result, history. */
export default function PatientImport() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();

  /** 062 (FR-051): a template download that fails says so. */
  const saveTemplate = async (build: () => void | Promise<void>) => {
    try {
      await build();
    } catch (err) {
      toast.show({ variant: 'error', message: exportErrorMessage(err, t) });
    }
  };

  const [branches, setBranches] = useState<branchesApi.Branch[]>([]);
  const [branchId, setBranchId] = useState<string>(user?.branch_id ?? '');
  const [columns, setColumns] = useState<patientImportsApi.ImportColumn[]>([]);
  const [history, setHistory] = useState<patientImportsApi.PatientImportSummary[]>([]);
  const [reading, setReading] = useState(false);
  const [readError, setReadError] = useState<ReadFileError | 'patient_import.missing_columns' | null>(null);
  const [missingColumns, setMissingColumns] = useState<string[]>([]);
  const [preview, setPreview] = useState<patientImportsApi.PatientImportSummary | null>(null);
  const [ticked, setTicked] = useState<Set<number>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [applyBusy, setApplyBusy] = useState(false);
  const [undoTarget, setUndoTarget] = useState<string | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const loadHistory = () => {
    patientImportsApi
      .list({ take: 20 })
      .then((page) => {
        setColumns(page.columns);
        setHistory(page.items);
      })
      .catch(() => undefined);
  };

  useEffect(() => {
    branchesApi.list().then(setBranches).catch(() => undefined);
    loadHistory();
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, []);

  // Polls while applying (contracts/ui.md Step 3): every 2 s until the status leaves `applying`.
  useEffect(() => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
    if (preview?.status !== 'applying') return;
    pollRef.current = setInterval(() => {
      patientImportsApi
        .get(preview.id)
        .then((updated) => {
          setPreview(updated);
          if (updated.status !== 'applying') loadHistory();
        })
        .catch(() => undefined);
    }, POLL_MS);
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preview?.status, preview?.id]);

  const reset = () => {
    setPreview(null);
    setReadError(null);
    setTicked(new Set());
    setError(null);
  };

  const handleFiles = async (files: File[]) => {
    const file = files[0];
    if (!file || !branchId) return;
    setReadError(null);
    setMissingColumns([]);
    setError(null);
    setReading(true);
    try {
      const result = await readImportFile(file);
      if (!result.ok) {
        setReadError(result.error);
        return;
      }
      const created = await patientImportsApi.preview({ branch_id: branchId, file_name: file.name, header: result.data.header, rows: result.data.rows });
      setPreview(created);
      setTicked(new Set());
    } catch (err) {
      const details = isApiError(err) ? (err.details as { columns?: string[] } | undefined) : undefined;
      if (isApiError(err) && err.status === 422 && Array.isArray(details?.columns)) {
        setReadError('patient_import.missing_columns');
        setMissingColumns(details!.columns!);
      } else {
        setError(isApiError(err) ? err.message : t('errors.unexpected'));
      }
    } finally {
      setReading(false);
    }
  };

  const toggleTick = (n: number) => {
    setTicked((prev) => {
      const next = new Set(prev);
      if (next.has(n)) next.delete(n);
      else next.add(n);
      return next;
    });
  };

  const apply = async () => {
    if (!preview) return;
    setApplyBusy(true);
    setError(null);
    try {
      const updated = await patientImportsApi.apply(preview.id, [...ticked]);
      setPreview(updated);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setApplyBusy(false);
    }
  };

  const discard = async () => {
    if (!preview) return;
    setApplyBusy(true);
    try {
      await patientImportsApi.discard(preview.id);
      toast.show({ variant: 'success', message: t('patient_import.discarded') });
      loadHistory();
      reset();
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setApplyBusy(false);
    }
  };

  const branchOptions = branches.map((b) => ({ value: b.id, label: i18n.language.startsWith('ar') && b.name_ar ? b.name_ar : b.name }));
  const importCount = (preview?.ready_count ?? 0) + ticked.size;

  return (
    <div>
      <PageHeader title={t('patient_import.title')} icon={<Upload />} />

      {preview && preview.status === 'previewed' && (
        <Card className="mb-ds-5">
          <h2 className="mb-ds-3 text-h3">{t('patient_import.step_preview')}</h2>
          <PreviewTable preview={preview} ticked={ticked} onToggleTick={toggleTick} />
          {error && <Alert variant="error" className="mt-ds-4">{error}</Alert>}
          <div className="mt-ds-4 flex flex-wrap gap-ds-3">
            <Button isLoading={applyBusy} disabled={applyBusy} onClick={() => void apply()}>
              {t('patient_import.apply', { count: importCount })}
            </Button>
            <Button variant="secondary" disabled={applyBusy} onClick={() => void discard()}>
              {t('patient_import.discard')}
            </Button>
          </div>
        </Card>
      )}

      {preview && preview.status === 'applying' && (
        <Card className="mb-ds-5">
          <h2 className="mb-ds-3 text-h3">{t('patient_import.step_applying')}</h2>
          <ProgressBar
            value={preview.created_count}
            max={preview.ready_count + ticked.size}
            label={`${preview.created_count} / ${preview.ready_count + ticked.size}`}
          />
        </Card>
      )}

      {preview && (preview.status === 'applied' || preview.status === 'failed') && (
        <Card className="mb-ds-5">
          <Alert variant={preview.status === 'applied' ? 'success' : 'error'}>
            {preview.status === 'applied'
              ? t('patient_import.result.success', { created: preview.created_count, skipped: preview.skipped_count, refused: preview.refused_count })
              : t('patient_import.result.failed', { created: preview.created_count })}
          </Alert>
          <div className="mt-ds-4 flex flex-wrap gap-ds-3">
            <Button variant="secondary" onClick={() => navigate('/patients')}>
              {t('patient_import.result.open_patients')}
            </Button>
            <Button onClick={reset}>{t('patient_import.result.import_another')}</Button>
          </div>
        </Card>
      )}

      {!preview && (
        <Card className="mb-ds-5">
          <h2 className="mb-ds-3 text-h3">{t('patient_import.step_choose')}</h2>
          {branchOptions.length > 1 && (
            <Select
              name="patient_import_branch"
              label={t('patient_import.branch')}
              value={branchId}
              onChange={(e) => setBranchId(e.target.value)}
              options={branchOptions}
              className="mb-ds-4 max-w-sm"
            />
          )}
          <div className="mb-ds-4 flex flex-wrap gap-ds-3">
            <Button variant="secondary" size="sm" onClick={() => void saveTemplate(() => downloadXlsxTemplate(columns, i18n.language === 'ar' ? 'ar' : 'en'))}>
              {t('patient_import.template_xlsx')}
            </Button>
            <Button variant="secondary" size="sm" onClick={() => void saveTemplate(() => downloadCsvTemplate(columns, i18n.language === 'ar' ? 'ar' : 'en'))}>
              {t('patient_import.template_csv')}
            </Button>
          </div>
          {readError && (
            <Alert variant="error" className="mb-ds-4">
              {t(readError)}
              {missingColumns.length > 0 && `: ${missingColumns.map((key) => t(`patient_import.column_${key}`, { defaultValue: key })).join(', ')}`}
            </Alert>
          )}
          {error && <Alert variant="error" className="mb-ds-4">{error}</Alert>}
          <FilePicker
            name="patient_import_file"
            label={t('patient_import.choose_file')}
            accept=".csv,.xlsx"
            disabled={reading || !branchId}
            onFiles={(files) => void handleFiles(files)}
          />
        </Card>
      )}

      <ImportHistory items={history} onUndo={setUndoTarget} />

      <UndoDialog
        importId={undoTarget}
        onClose={() => setUndoTarget(null)}
        onUndone={() => {
          loadHistory();
        }}
      />
    </div>
  );
}
