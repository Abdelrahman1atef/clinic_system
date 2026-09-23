import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import * as dentalApi from '../../api/dental';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { Alert, Button, Checkbox, Modal, Select, Textarea } from '../ui';

export interface ConditionDialogProps {
  open: boolean;
  toothId: string;
  validSurfaces: string[];
  encounterId?: string;
  onClose: () => void;
  onSaved: (condition: dentalApi.ToothCondition) => void;
}

const CONDITION_TYPES: dentalApi.ToothConditionType[] = ['caries', 'fracture', 'abscess', 'periodontitis', 'erosion', 'other'];
const SEVERITIES: dentalApi.ToothConditionSeverity[] = ['mild', 'moderate', 'severe'];

export function ConditionDialog({ open, toothId, validSurfaces, encounterId, onClose, onSaved }: ConditionDialogProps) {
  const { t } = useTranslation();
  const form = useFieldErrors();
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState({ condition: 'caries' as dentalApi.ToothConditionType, severity: 'mild' as dentalApi.ToothConditionSeverity, surfaces: [] as string[], description: '' });

  useEffect(() => {
    if (open) {
      form.reset();
      setDraft({ condition: 'caries', severity: 'mild', surfaces: [], description: '' });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const toggleSurface = (surface: string) =>
    setDraft((d) => ({ ...d, surfaces: d.surfaces.includes(surface) ? d.surfaces.filter((s) => s !== surface) : [...d.surfaces, surface] }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    form.reset();
    try {
      const saved = await dentalApi.addCondition(toothId, {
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
      title={t('dental.condition_dialog.title')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" form="condition-form" isLoading={saving}>{t('dental.condition_dialog.submit')}</Button>
        </>
      }
    >
      <form id="condition-form" onSubmit={submit} className="space-y-ds-4" noValidate>
        {form.banner && <Alert variant="error">{form.banner}</Alert>}
        <Select
          name="condition"
          label={t('dental.condition_dialog.condition')}
          value={draft.condition}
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
        <div>
          <p className="mb-ds-1 text-sm font-medium text-text">{t('dental.condition_dialog.surfaces')}</p>
          <div className="flex flex-wrap gap-ds-3">
            {validSurfaces.map((surface) => (
              <Checkbox key={surface} label={t(`dental.surface.${surface}`)} checked={draft.surfaces.includes(surface)} onChange={() => toggleSurface(surface)} />
            ))}
          </div>
        </div>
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
