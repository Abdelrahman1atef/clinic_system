import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import * as encountersApi from '../../api/encounters';
import { isApiError } from '../../api/client';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { useToothLabelMode } from '../../hooks/useToothLabelMode';
import { TeethPicker } from '../documents/TeethPicker';
import ToothPickerPanel from '../dental/picker/ToothPickerPanel';
import { Alert, Button, Input, Modal, SegmentedControl, Select } from '../ui';
import { SuggestedTextarea } from '../text-suggestions/SuggestedTextarea';

export interface FindingDialogProps {
  open: boolean;
  encounterId: string;
  /** For the *Pick on chart* panel. */
  patientId: string;
  patientDateOfBirth?: string | null;
  /** The finding being edited; null creates one of `kind`. */
  finding: encountersApi.Diagnosis | null;
  /** New findings take this kind; an existing one keeps its own (it cannot change). */
  kind: encountersApi.FindingKind;
  /** The typed search text, when opened from the search box's free-text option. */
  initialName?: string;
  /** 014 P3 (S009-3): whether the visit already has a primary diagnosis — the first one starts as Primary. */
  hasPrimary?: boolean;
  onClose: () => void;
  onSaved: (finding: encountersApi.Diagnosis) => void;
}

interface Draft {
  name: string;
  name_ar: string;
  code: string;
  type: encountersApi.DiagnosisType;
  certainty: encountersApi.DiagnosisCertainty;
  severity: encountersApi.DiagnosisSeverity | undefined;
  tooth_numbers: number[];
  /** 021 US7 (FR-048): the side of a finding without teeth; null = not recorded. */
  laterality: encountersApi.FindingLaterality | null;
  description: string;
  notes: string;
}

const blank = (hasPrimary: boolean, name: string): Draft => ({
  name, name_ar: '', code: '', type: hasPrimary ? 'secondary' : 'primary', certainty: 'confirmed', severity: undefined, tooth_numbers: [], laterality: null,
  description: '', notes: '',
});

const draftOf = (f: encountersApi.Diagnosis): Draft => ({
  name: f.name,
  name_ar: f.name_ar ?? '',
  code: f.code ?? '',
  type: f.type ?? 'secondary',
  certainty: f.certainty ?? 'confirmed',
  severity: f.severity ?? undefined,
  tooth_numbers: f.tooth_numbers ?? [],
  laterality: f.laterality ?? null,
  description: f.description ?? '',
  notes: f.notes ?? '',
});

/**
 * Spec §9 v1.10 rules 11–13 (017): add or edit a finding — a diagnosis, symptom, sign or chronic condition. A finding
 * picked from the catalogue keeps its catalogue names (read-only); a free-text one may carry both names and a code.
 * The kind never changes after creation. 021 US7 (FR-048): a finding without teeth may carry its side.
 */
export function FindingDialog({ open, encounterId, patientId, patientDateOfBirth, finding, kind, initialName = '', hasPrimary = true, onClose, onSaved }: FindingDialogProps) {
  const { t } = useTranslation();
  const form = useFieldErrors();
  const [labelMode] = useToothLabelMode();
  const [saving, setSaving] = useState(false);
  /**
   * 079 #146 (T127): the submission's `Idempotency-Key`. A retry after a lost answer carries the same key, so the finding is replayed
   * instead of recorded twice; a finished submission rotates it, so the next one is a new request.
   */
  const submissionKey = useRef<string>(crypto.randomUUID());
  /** The save may have landed - no answer came back. Said plainly, and the retry keeps the same key. */
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [picking, setPicking] = useState(false);
  const [draft, setDraft] = useState<Draft>(blank(hasPrimary, initialName));

  const effectiveKind = finding?.kind ?? kind;
  const isDiagnosis = effectiveKind === 'diagnosis';
  // A catalogue finding's names and code are a snapshot of the catalogue — only free text is editable.
  const namesLocked = !!finding?.catalog_item_id;

  useEffect(() => {
    form.reset();
    setPicking(false);
    setDraft(finding ? draftOf(finding) : blank(hasPrimary, initialName));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finding, open]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    form.reset();
    try {
      // 021 US7: a side only without teeth; an edit always sends it so it can be cleared.
      const laterality = draft.tooth_numbers.length > 0 ? null : draft.laterality;
      const shared: encountersApi.DiagnosisInput = {
        severity: draft.severity,
        tooth_numbers: draft.tooth_numbers,
        ...(finding || laterality ? { laterality } : {}),
        description: draft.description || undefined,
        notes: draft.notes || undefined,
        ...(isDiagnosis ? { type: draft.type, certainty: draft.certainty } : {}),
      };
      const names: encountersApi.DiagnosisInput = namesLocked ? {} : { name: draft.name, name_ar: draft.name_ar || undefined, code: draft.code || undefined };
      const saved = finding
        ? await encountersApi.updateDiagnosis(finding.id, { ...names, ...shared, ...(finding.updated_at ? { expected_updated_at: finding.updated_at } : {}) })
        : await encountersApi.addDiagnosis(encounterId, { kind: effectiveKind, ...names, ...shared }, `${submissionKey.current}:${effectiveKind}`);
      // A finished submission never reuses its key.
      if (!finding) submissionKey.current = crypto.randomUUID();
      setUnconfirmed(false);
      onSaved(saved);
    } catch (err) {
      // A lost answer comes back as ApiError(0, 'errors.network') - an ApiError, so status 0 is the test.
      setUnconfirmed(!finding && (!isApiError(err) || err.status === 0));
      form.setFromError(err);
    } finally {
      setSaving(false);
    }
  };

  const kindLabel = t(`encounter.findings.kind.${effectiveKind}`);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t(finding ? 'encounter.findings.dialog_edit' : 'encounter.findings.dialog_add', { kind: kindLabel })}
      footer={
        picking ? undefined : (
          <>
            <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="submit" form="finding-form" isLoading={saving}>{t('common.save')}</Button>
          </>
        )
      }
    >
      {picking && (
        <ToothPickerPanel
          mode="multiple"
          value={draft.tooth_numbers}
          patientId={patientId}
          patientDateOfBirth={patientDateOfBirth}
          onConfirm={(numbers) => {
            setDraft((d) => ({ ...d, tooth_numbers: numbers }));
            setPicking(false);
          }}
          onCancel={() => setPicking(false)}
        />
      )}
      <form id="finding-form" hidden={picking} onSubmit={submit} className="space-y-ds-4" noValidate>
        {unconfirmed && <Alert variant="warning">{t('encounter.findings.unconfirmed')}</Alert>}
        {form.banner && <Alert variant="error">{form.banner}</Alert>}
        {!finding && effectiveKind === 'chronic_condition' && <Alert variant="info">{t('encounter.findings.chronic_hint')}</Alert>}
        <Input
          name="name"
          required
          label={t('encounter.findings.name_en')}
          value={draft.name}
          disabled={namesLocked}
          error={form.fieldErrors.name}
          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
        />
        <Input
          name="name_ar"
          dir="rtl"
          label={t('encounter.findings.name_ar')}
          value={draft.name_ar}
          disabled={namesLocked}
          error={form.fieldErrors.name_ar}
          onChange={(e) => setDraft({ ...draft, name_ar: e.target.value })}
        />
        <div className="grid grid-cols-1 gap-ds-4 md:grid-cols-2">
          <Input
            name="code"
            dir="ltr"
            label={t('encounter.diagnosis.code')}
            value={draft.code}
            disabled={namesLocked}
            error={form.fieldErrors.code}
            onChange={(e) => setDraft({ ...draft, code: e.target.value })}
          />
          <Select
            name="severity"
            label={t('encounter.diagnosis.severity')}
            value={draft.severity ?? ''}
            onChange={(e) => setDraft({ ...draft, severity: (e.target.value || undefined) as encountersApi.DiagnosisSeverity | undefined })}
            options={[{ value: '', label: '—' }, ...encountersApi.DIAGNOSIS_SEVERITIES.map((v) => ({ value: v, label: t(`encounter.diagnosis.severity_${v}`) }))]}
          />
        </div>
        {isDiagnosis && (
          <div className="grid grid-cols-1 gap-ds-4 md:grid-cols-2">
            <SegmentedControl
              name="type"
              label={t('encounter.findings.role_label')}
              value={draft.type}
              onChange={(value) => value && setDraft({ ...draft, type: value as encountersApi.DiagnosisType })}
              options={encountersApi.DIAGNOSIS_TYPES.map((v) => ({ value: v, label: t(`encounter.findings.role.${v}`) }))}
            />
            <SegmentedControl
              name="certainty"
              label={t('encounter.findings.certainty_label')}
              value={draft.certainty}
              onChange={(value) => value && setDraft({ ...draft, certainty: value as encountersApi.DiagnosisCertainty })}
              options={encountersApi.DIAGNOSIS_CERTAINTIES.map((v) => ({ value: v, label: t(`encounter.findings.certainty.${v}`) }))}
            />
          </div>
        )}
        <TeethPicker
          name="finding-teeth"
          label={t('encounter.findings.teeth')}
          value={draft.tooth_numbers}
          onChange={(numbers) => setDraft({ ...draft, tooth_numbers: numbers, laterality: numbers.length > 0 ? null : draft.laterality })}
          labelMode={labelMode}
          onPickOnChart={() => setPicking(true)}
        />
        {form.fieldErrors.tooth_numbers && <p role="alert" className="text-sm text-danger">{form.fieldErrors.tooth_numbers}</p>}
        {/* 021 US7 (FR-048): the side of a finding without teeth (a temporomandibular or salivary gland finding). */}
        <SegmentedControl
          name="laterality"
          label={t('encounter.findings.side.label')}
          hint={draft.tooth_numbers.length > 0 ? t('encounter.findings.side.teeth_hint') : undefined}
          allowDeselect
          wrap
          value={draft.tooth_numbers.length > 0 ? null : draft.laterality}
          disabled={draft.tooth_numbers.length > 0}
          error={form.fieldErrors.laterality}
          onChange={(value) => setDraft({ ...draft, laterality: value as encountersApi.FindingLaterality | null })}
          options={encountersApi.FINDING_LATERALITIES.map((v) => ({ value: v, label: t(`encounter.findings.side.${v}`) }))}
        />
        <SuggestedTextarea suggestions="examination_notes" name="description" label={t('encounter.diagnosis.description')} value={draft.description} onValueChange={(description) => setDraft({ ...draft, description })} rows={2} />
        <SuggestedTextarea suggestions="clinical_notes" name="notes" label={t('encounter.diagnosis.notes')} value={draft.notes} onValueChange={(notes) => setDraft({ ...draft, notes })} rows={2} />
      </form>
    </Modal>
  );
}

export default FindingDialog;
