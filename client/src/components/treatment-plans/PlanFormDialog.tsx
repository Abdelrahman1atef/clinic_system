import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import * as treatmentPlansApi from '../../api/treatment-plans';
import * as providersApi from '../../api/providers';
import { providerName } from '../../api/providers';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { Alert, Button, Input, Modal, Select, Textarea } from '../ui';

export interface PlanFormDialogProps {
  open: boolean;
  patientId: string;
  /** Set when opened from a visit (§11 "New plan from this visit") — create only. */
  encounterId?: string;
  /** Present -> header edit mode instead of create. */
  plan?: treatmentPlansApi.PlanDetail | null;
  onClose: () => void;
  /** Called with the created/updated plan; the caller navigates on create. */
  onSaved: (plan: treatmentPlansApi.PlanDetail) => void;
}

/** T025 — create a draft plan (optionally from a visit) or edit an existing plan's header fields. */
export function PlanFormDialog({ open, patientId, encounterId, plan, onClose, onSaved }: PlanFormDialogProps) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const form = useFieldErrors();
  const [saving, setSaving] = useState(false);
  const [providers, setProviders] = useState<providersApi.Provider[]>([]);
  const [draft, setDraft] = useState({ title: '', description: '', notes: '', provider_id: '' });

  useEffect(() => {
    providersApi.list().then(setProviders).catch(() => setProviders([]));
  }, []);

  useEffect(() => {
    form.reset();
    setDraft(
      plan
        ? { title: plan.title, description: plan.description ?? '', notes: plan.notes ?? '', provider_id: plan.provider.id }
        : { title: '', description: '', notes: '', provider_id: '' }
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan, open]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    form.reset();
    try {
      if (plan) {
        const updated = await treatmentPlansApi.update(plan.id, {
          title: draft.title,
          description: draft.description || undefined,
          notes: draft.notes || undefined,
          provider_id: draft.provider_id || undefined,
        });
        onSaved(updated);
      } else {
        const created = await treatmentPlansApi.create({
          patient_id: patientId,
          title: draft.title,
          description: draft.description || undefined,
          notes: draft.notes || undefined,
          provider_id: draft.provider_id || undefined,
          encounter_id: encounterId,
        });
        onSaved(created);
        navigate(`/treatment-plans/${created.id}`);
      }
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
      title={plan ? t('treatment_plan.dialog.edit_title') : t('treatment_plan.dialog.new_title')}
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" form="plan-form" isLoading={saving}>{t('common.save')}</Button>
        </>
      }
    >
      <form id="plan-form" onSubmit={submit} className="space-y-ds-4" noValidate>
        {form.banner && <Alert variant="error">{form.banner}</Alert>}
        <Input name="title" required label={t('treatment_plan.title_label')} value={draft.title} error={form.fieldErrors.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
        <Select
          name="provider_id"
          label={t('treatment_plan.provider')}
          value={draft.provider_id}
          error={form.fieldErrors.provider_id}
          onChange={(e) => setDraft({ ...draft, provider_id: e.target.value })}
          options={[{ value: '', label: '—' }, ...providers.map((p) => ({ value: p.id, label: providerName(p, i18n.language) }))]}
        />
        <Textarea name="description" label={t('treatment_plan.description')} value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} rows={2} />
        <Textarea name="notes" label={t('treatment_plan.notes')} value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} rows={2} />
      </form>
    </Modal>
  );
}

export default PlanFormDialog;
