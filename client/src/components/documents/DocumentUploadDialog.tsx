import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as documentsApi from '../../api/documents';
import * as encountersApi from '../../api/encounters';
import { isApiError } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { usePermissions } from '../../hooks/usePermissions';
import { canSeePrivate, precheck, ACCEPT, MAX_FILES, TOOTH_CATEGORIES } from './documents';
import { TeethPicker } from './TeethPicker';
import ToothPickerPanel from '../dental/picker/ToothPickerPanel';
import type { LabelMode } from '../dental/teeth';
import { Alert, Button, Checkbox, FilePicker, Input, Modal, SegmentedControl, Select, useToast } from '../ui';
import { SuggestedTextarea } from '../text-suggestions/SuggestedTextarea';
import { localToday } from '../../utils/date';

export interface DocumentUploadDialogProps {
  open: boolean;
  onClose: () => void;
  onUploaded: (docs: documentsApi.DocumentDto[]) => void;
  patientId: string;
  /** 016: presets the *Pick on chart* dentition when the caller has it (unknown → adult). */
  patientDateOfBirth?: string | null;
  encounterId?: string;
  defaultCategory?: documentsApi.DocumentCategory;
  defaultTeeth?: number[];
  labelMode?: LabelMode;
  /** 014 P5 (S012-1 / S012-13): files already picked by the button that opened the dialog. */
  initialFiles?: File[];
}

interface FileRow {
  file: File;
  title: string;
  status: 'pending' | 'uploading' | 'success' | 'error';
  error?: string;
  /** 013 B012-5: whether sending the same file again could succeed (network, rate limit, server error).
   * A file refused for its size, type or content needs a different file instead. */
  retryable: boolean;
  progress: number;
}

type Outcome = { index: number; dto: documentsApi.DocumentDto | null };

const CONCURRENCY = 2;

export function DocumentUploadDialog({
  open,
  onClose,
  onUploaded,
  patientId,
  patientDateOfBirth,
  encounterId,
  defaultCategory,
  defaultTeeth,
  labelMode,
  initialFiles,
}: DocumentUploadDialogProps) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { can } = usePermissions();
  const toast = useToast();
  const [rows, setRows] = useState<FileRow[]>([]);
  const [category, setCategory] = useState<documentsApi.DocumentCategory>(defaultCategory ?? 'other');
  const [description, setDescription] = useState('');
  const [teeth, setTeeth] = useState<number[]>(defaultTeeth ?? []);
  // 016 US3: *Pick on chart* swaps the body for the tooth picker; the form and the file queue stay mounted.
  const [picking, setPicking] = useState(false);
  const [isPrivate, setIsPrivate] = useState(false);
  const [visitId, setVisitId] = useState('');
  const [visits, setVisits] = useState<encountersApi.EncounterListItem[]>([]);
  const [listError, setListError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const showVisitPicker = !encounterId && can('encounters', 'read');

  useEffect(() => {
    if (!open) return;
    setPicking(false);
    setRows([]);
    if (initialFiles?.length) addFiles(initialFiles, []);
    setCategory(defaultCategory ?? 'other');
    setDescription('');
    setTeeth(defaultTeeth ?? []);
    setIsPrivate(false);
    setVisitId('');
    setListError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open || !showVisitPicker) return;
    encountersApi
      .list({ patient_id: patientId })
      .then((res) => {
        const open = res.items.filter((e) => e.status !== 'cancelled');
        setVisits(open);
        // 014 P3 (S012-2): the patient's only visit in progress today is the one being documented.
        const today = localToday();
        const current = open.filter((e) => e.status === 'in_progress' && e.encounter_date.slice(0, 10) === today);
        if (current.length === 1) setVisitId((chosen) => chosen || current[0].id);
      })
      .catch(() => setVisits([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, showVisitPicker, patientId]);

  const showTeeth = TOOTH_CATEGORIES.includes(category);
  const seePrivate = canSeePrivate(user);

  const addFiles = (files: File[], current: FileRow[] = rows) => {
    setListError(null);
    if (current.length + files.length > MAX_FILES) {
      setListError(t('documents.errors.max_files'));
      return;
    }
    const added: FileRow[] = files.map((file) => {
      const err = precheck(file);
      return {
        file,
        title: '',
        status: err ? 'error' : 'pending',
        error: err ? t(`documents.errors.${err}`) : undefined,
        retryable: false,
        progress: 0,
      };
    });
    setRows((prev) => [...prev, ...added]);
  };

  const updateRow = (index: number, patch: Partial<FileRow>) =>
    setRows((prev) => prev.map((r, i) => (i === index ? { ...r, ...patch } : r)));

  const uploadOne = async (index: number, row: FileRow) => {
    updateRow(index, { status: 'uploading', progress: 0, error: undefined, retryable: false });
    const form = new FormData();
    form.append('file', row.file, row.file.name);
    form.append('patient_id', patientId);
    form.append('category', category);
    if (row.title) form.append('title', row.title);
    if (description) form.append('description', description);
    const effectiveEncounterId = encounterId ?? (visitId || undefined);
    if (effectiveEncounterId) form.append('encounter_id', effectiveEncounterId);
    if (isPrivate) form.append('is_private', 'true');
    for (const n of teeth) form.append('tooth_numbers', String(n));

    try {
      const dto = await documentsApi.upload(form, (fraction) => updateRow(index, { progress: fraction }));
      updateRow(index, { status: 'success', progress: 1 });
      return dto;
    } catch (err) {
      const status = isApiError(err) ? err.status : 0;
      updateRow(index, {
        status: 'error',
        error: isApiError(err) ? err.message : t('errors.unexpected'),
        retryable: status === 0 || status === 429 || status >= 500,
      });
      return null;
    }
  };

  const runQueue = async (indices: number[]) => {
    setSubmitting(true);
    const outcomes: Outcome[] = [];
    const queue = [...indices];
    const workers = Array.from({ length: Math.min(CONCURRENCY, queue.length) }, async () => {
      while (queue.length > 0) {
        const idx = queue.shift();
        if (idx === undefined) return;
        outcomes.push({ index: idx, dto: await uploadOne(idx, rows[idx]) });
      }
    });
    await Promise.all(workers);
    setSubmitting(false);
    return outcomes;
  };

  /**
   * 013 B012-1: after a run the lists refresh once; the dialog closes — with a confirmation naming what was
   * uploaded — only when every file has succeeded. Any failure keeps it open with each file's result.
   */
  const finishRun = (outcomes: Outcome[]) => {
    const uploaded = outcomes.flatMap((o) => (o.dto ? [o.dto] : []));
    if (uploaded.length > 0) onUploaded(uploaded);
    const statusAfter = (r: FileRow, i: number) => {
      const o = outcomes.find((x) => x.index === i);
      return o ? (o.dto ? 'success' : 'error') : r.status;
    };
    if (!rows.every((r, i) => statusAfter(r, i) === 'success')) return;
    const categoryLabel = t(`documents.categories.${category}`);
    const only = rows.length === 1 ? uploaded[0] : undefined;
    toast.show({
      variant: 'success',
      message: only
        ? t('documents.toast.uploaded_one', { name: only.title || only.file_name, category: categoryLabel })
        : t('documents.toast.uploaded_many', { count: rows.length, category: categoryLabel }),
    });
    onClose();
  };

  const handleUpload = async () => {
    const pendingIndices = rows.map((r, i) => [r, i] as const).filter(([r]) => r.status === 'pending').map(([, i]) => i);
    if (pendingIndices.length === 0) return;
    finishRun(await runQueue(pendingIndices));
  };

  // 013 B012-5: only failures that could succeed on a second try are sent again.
  const retryableIndices = rows.map((r, i) => [r, i] as const).filter(([r]) => r.status === 'error' && r.retryable).map(([, i]) => i);

  const handleRetry = async () => {
    if (retryableIndices.length === 0) return;
    finishRun(await runQueue(retryableIndices));
  };

  const hasFailed = retryableIndices.length > 0;
  const allDone = rows.length > 0 && rows.every((r) => r.status === 'success' || r.status === 'error');

  return (
    <Modal open={open} onClose={onClose} title={t('documents.upload_dialog.title')} size="lg">
      {picking && (
        <ToothPickerPanel
          mode="multiple"
          value={teeth}
          patientId={patientId}
          patientDateOfBirth={patientDateOfBirth}
          onConfirm={(numbers) => {
            setTeeth(numbers);
            setPicking(false);
          }}
          onCancel={() => setPicking(false)}
        />
      )}
      <div hidden={picking} className="flex flex-col gap-ds-4">
        {listError && <Alert variant="error">{listError}</Alert>}
        <FilePicker name="document-files" accept={ACCEPT} multiple onFiles={addFiles} />

        {rows.length > 0 && (
          <ul className="flex flex-col gap-ds-2">
            {rows.map((row, i) => (
              <li key={i} className="flex items-center gap-ds-3 border-b border-border pb-ds-2">
                <span className="min-w-0 flex-1 truncate text-sm">{row.file.name}</span>
                <Input
                  name={`title-${i}`}
                  placeholder={t('documents.upload_dialog.file_title')}
                  value={row.title}
                  disabled={row.status !== 'pending'}
                  onChange={(e) => updateRow(i, { title: e.target.value })}
                />
                {row.status === 'success' && <span data-testid={`result-${i}`}>{t('documents.results.success')}</span>}
                {row.status === 'error' && (
                  <span data-testid={`result-${i}`} className="text-danger">
                    {row.error ?? t('documents.results.failed')}
                    {!row.retryable && <span className="block text-sm text-text-secondary">{t('documents.results.needs_different_file')}</span>}
                  </span>
                )}
                {row.status === 'uploading' && <span>{Math.round(row.progress * 100)}%</span>}
              </li>
            ))}
          </ul>
        )}

        {/* 014 P2 (S012-1): category in one click. */}
        <SegmentedControl
          name="category"
          label={t('documents.upload_dialog.category')}
          required
          wrap
          value={category}
          onChange={(value) => value && setCategory(value as documentsApi.DocumentCategory)}
          options={documentsApi.DOCUMENT_CATEGORIES.map((c) => ({ value: c, label: t(`documents.categories.${c}`) }))}
        />
        <SuggestedTextarea
          suggestions="document_notes"
          name="description"
          label={t('documents.upload_dialog.description')}
          value={description}
          onValueChange={setDescription}
        />
        {showTeeth && <TeethPicker name="teeth" value={teeth} onChange={setTeeth} labelMode={labelMode} onPickOnChart={() => setPicking(true)} />}
        {showVisitPicker && (
          <Select
            name="visit"
            label={t('documents.upload_dialog.visit')}
            value={visitId}
            onChange={(e) => setVisitId(e.target.value)}
            placeholder={t('documents.upload_dialog.no_visit')}
            options={visits.map((v) => ({ value: v.id, label: v.encounter_number }))}
          />
        )}
        {seePrivate && (
          <Checkbox
            label={t('documents.upload_dialog.private')}
            checked={isPrivate}
            onChange={(e) => setIsPrivate(e.target.checked)}
          />
        )}

        <div className="flex justify-end gap-ds-2">
          {hasFailed && (
            <Button type="button" variant="secondary" onClick={handleRetry} disabled={submitting}>
              {t('documents.actions.retry_failed')}
            </Button>
          )}
          {allDone ? (
            <Button type="button" variant="primary" onClick={onClose}>
              {t('documents.actions.done')}
            </Button>
          ) : (
            <Button type="button" variant="primary" onClick={handleUpload} disabled={submitting || rows.every((r) => r.status !== 'pending')}>
              {t('documents.actions.upload')}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}
