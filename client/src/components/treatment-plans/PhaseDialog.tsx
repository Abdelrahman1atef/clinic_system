import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import * as treatmentPlansApi from '../../api/treatment-plans';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { Alert, Button, Input, Modal } from '../ui';
import { SuggestedTextarea } from '../text-suggestions/SuggestedTextarea';

export interface PhaseDialogProps {
  open: boolean;
  planId: string;
  phase: treatmentPlansApi.TreatmentPhase | null;
  onClose: () => void;
  onSaved: () => void;
}

/** T025 — add or rename a treatment phase. */
export function PhaseDialog({ open, planId, phase, onClose, onSaved }: PhaseDialogProps) {
  const { t } = useTranslation();
  const form = useFieldErrors();
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState({ name: '', description: '' });

  useEffect(() => {
    form.reset();
    setDraft(phase ? { name: phase.name, description: phase.description ?? '' } : { name: '', description: '' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, open]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    form.reset();
    try {
      if (phase) await treatmentPlansApi.updatePhase(phase.id, { name: draft.name, description: draft.description || undefined });
      else await treatmentPlansApi.addPhase(planId, { name: draft.name, description: draft.description || undefined });
      onSaved();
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
      title={phase ? t('treatment_plan.dialog.phase_edit_title') : t('treatment_plan.dialog.phase_new_title')}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" form="phase-form" isLoading={saving}>{t('common.save')}</Button>
        </>
      }
    >
      <form id="phase-form" onSubmit={submit} className="space-y-ds-4" noValidate>
        {form.banner && <Alert variant="error">{form.banner}</Alert>}
        <Input name="name" required label={t('treatment_plan.dialog.phase_name')} value={draft.name} error={form.fieldErrors.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
        <SuggestedTextarea suggestions="plan_notes" name="description" label={t('treatment_plan.description')} value={draft.description} onValueChange={(description) => setDraft({ ...draft, description })} rows={2} />
      </form>
    </Modal>
  );
}

export default PhaseDialog;
