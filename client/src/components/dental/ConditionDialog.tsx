import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import * as dentalApi from '../../api/dental';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { Alert, Button, Modal, Select, Textarea } from '../ui';
import SurfacePicker from './SurfacePicker';

export interface ConditionDialogProps {
  open: boolean;
  tooth: dentalApi.Tooth;
  /** When set the dialog edits this condition (FR-025); otherwise it adds a new one. */
  condition?: dentalApi.ToothCondition | null;
  encounterId?: string;
  onClose: () => void;
  onSaved: (condition: dentalApi.ToothCondition) => void;
}

const CONDITION_TYPES: dentalApi.ToothConditionType[] = ['caries', 'fracture', 'abscess', 'periodontitis', 'erosion', 'other'];
const SEVERITIES: dentalApi.ToothConditionSeverity[] = ['mild', 'moderate', 'severe'];

const emptyDraft = () => ({ condition: 'caries' as dentalApi.ToothConditionType, severity: 'mild' as dentalApi.ToothConditionSeverity, surfaces: [] as string[], description: '' });

export function ConditionDialog({ open, tooth, condition, encounterId, onClose, onSaved }: ConditionDialogProps) {
  const { t } = useTranslation();
  const form = useFieldErrors();
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState(emptyDraft);
  const editing = Boolean(condition);

  useEffect(() => {
    if (!open) return;
    form.reset();
    setDraft(
      condition
        ? { condition: condition.condition, severity: condition.severity, surfaces: condition.surfaces, description: condition.description ?? '' }
        : emptyDraft(),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, condition]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    form.reset();
    try {
      const saved = condition
        ? await dentalApi.updateCondition(condition.id, {
            surfaces: draft.surfaces,
            severity: draft.severity,
            description: draft.description || null,
          })
        : await dentalApi.addCondition(tooth.id, {
            condition: draft.condition,
            severity: draft.severity,
            surfaces: draft.surfaces,
            description: draft.description || undefined,
            encounter_id: encounterId,
          });
      onSaved(saved);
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
      title={editing ? t('dental.condition_dialog.edit_title') : t('dental.condition_dialog.title')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" form="condition-form" isLoading={saving}>{t('dental.condition_dialog.submit')}</Button>
        </>
      }
    >
      <form id="condition-form" onSubmit={submit} className="space-y-ds-4" noValidate>
        {form.banner && <Alert variant="error">{form.banner}</Alert>}
        <div className="grid grid-cols-1 gap-ds-4 sm:grid-cols-2">
          <Select
            name="condition"
            label={t('dental.condition_dialog.condition')}
            value={draft.condition}
            disabled={editing}
            error={form.fieldErrors.condition}
            onChange={(e) => setDraft({ ...draft, condition: e.target.value as dentalApi.ToothConditionType })}
            options={CONDITION_TYPES.map((c) => ({ value: c, label: t(`dental.condition_type.${c}`) }))}
          />
          <Select
            name="severity"
            label={t('dental.condition_dialog.severity')}
            value={draft.severity}
            error={form.fieldErrors.severity}
            onChange={(e) => setDraft({ ...draft, severity: e.target.value as dentalApi.ToothConditionSeverity })}
            options={SEVERITIES.map((s) => ({ value: s, label: t(`dental.condition_severity.${s}`) }))}
          />
        </div>
        <SurfacePicker
          toothNumber={tooth.tooth_number}
          value={draft.surfaces}
          onChange={(surfaces) => setDraft((d) => ({ ...d, surfaces }))}
          conditions={tooth.conditions}
          excludeConditionId={condition?.id}
          label={t('dental.condition_dialog.surfaces')}
          error={form.fieldErrors.surfaces}
        />
        <Textarea
          name="description"
          label={t('dental.condition_dialog.description')}
          value={draft.description}
          onChange={(e) => setDraft({ ...draft, description: e.target.value })}
          rows={2}
        />
      </form>
    </Modal>
  );
}

export default ConditionDialog;
