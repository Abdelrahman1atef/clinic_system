import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import * as encountersApi from '../../api/encounters';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { Alert, Button, Input, Modal, SegmentedControl, Select, Textarea } from '../ui';

export interface DiagnosisDialogProps {
  open: boolean;
  encounterId: string;
  diagnosis: encountersApi.Diagnosis | null;
  onClose: () => void;
  onSaved: (diagnosis: encountersApi.Diagnosis) => void;
  /** 014 P3 (S009-3): whether the visit already has a primary diagnosis — the first one starts as Primary. */
  hasPrimary?: boolean;
}

/** Spec §9 rule 5: primary/secondary + optional severity, on an open encounter only. */
export function DiagnosisDialog({ open, encounterId, diagnosis, onClose, onSaved, hasPrimary = true }: DiagnosisDialogProps) {
  const { t } = useTranslation();
  const form = useFieldErrors();
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState<encountersApi.DiagnosisInput>({ name: '', code: '', type: 'secondary', severity: undefined, description: '', notes: '' });

  useEffect(() => {
    form.reset();
    setDraft(
      diagnosis
        ? { name: diagnosis.name, code: diagnosis.code ?? '', type: diagnosis.type, severity: diagnosis.severity ?? undefined, description: diagnosis.description ?? '', notes: diagnosis.notes ?? '' }
        : { name: '', code: '', type: hasPrimary ? 'secondary' : 'primary', severity: undefined, description: '', notes: '' }
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [diagnosis, open]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    form.reset();
    try {
      const input: encountersApi.DiagnosisInput = { ...draft, code: draft.code || undefined, description: draft.description || undefined, notes: draft.notes || undefined };
      const saved = diagnosis ? await encountersApi.updateDiagnosis(diagnosis.id, input) : await encountersApi.addDiagnosis(encounterId, input);
      onSaved(saved as encountersApi.Diagnosis);
    } catch (err) {
      form.setFromError(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={diagnosis ? t('common.edit') : t('encounter.add_diagnosis')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" form="diagnosis-form" isLoading={saving}>{t('common.save')}</Button>
        </>
      }
    >
      <form id="diagnosis-form" onSubmit={submit} className="space-y-ds-4" noValidate>
        {form.banner && <Alert variant="error">{form.banner}</Alert>}
        <Input name="name" required label={t('encounter.diagnosis.name')} value={draft.name} error={form.fieldErrors.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
        <div className="grid grid-cols-1 gap-ds-4 md:grid-cols-2">
          <Input name="code" label={t('encounter.diagnosis.code')} value={draft.code ?? ''} onChange={(e) => setDraft({ ...draft, code: e.target.value })} />
          <SegmentedControl
            name="type"
            label={t('encounter.diagnosis.type')}
            value={draft.type ?? null}
            onChange={(value) => value && setDraft({ ...draft, type: value as encountersApi.DiagnosisType })}
            options={encountersApi.DIAGNOSIS_TYPES.map((v) => ({ value: v, label: t(`encounter.diagnosis.type_${v}`) }))}
          />
          <Select
            name="severity"
            label={t('encounter.diagnosis.severity')}
            value={draft.severity ?? ''}
            onChange={(e) => setDraft({ ...draft, severity: (e.target.value || undefined) as encountersApi.DiagnosisSeverity | undefined })}
            options={[{ value: '', label: '—' }, ...encountersApi.DIAGNOSIS_SEVERITIES.map((v) => ({ value: v, label: t(`encounter.diagnosis.severity_${v}`) }))]}
          />
        </div>
        <Textarea name="description" label={t('encounter.diagnosis.description')} value={draft.description ?? ''} onChange={(e) => setDraft({ ...draft, description: e.target.value })} rows={2} />
        <Textarea name="notes" label={t('encounter.diagnosis.notes')} value={draft.notes ?? ''} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} rows={2} />
      </form>
    </Modal>
  );
}

export default DiagnosisDialog;
