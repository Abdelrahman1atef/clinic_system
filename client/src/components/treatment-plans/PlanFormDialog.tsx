import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import * as treatmentPlansApi from '../../api/treatment-plans';
import * as providersApi from '../../api/providers';
import { providerName } from '../../api/providers';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { Alert, Button, Input, Modal, Select, useToast } from '../ui';
import { SuggestedTextarea } from '../text-suggestions/SuggestedTextarea';
import { useCurrency } from '../../hooks/useCurrency';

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
  /** 013 B011-2: plan discount is part of the locked prices once a plan is accepted (§11 rule 12). */
  pricesLocked?: boolean;
  /** 013 B011-5: the provider belongs to the plan content — only an approver changes it outside draft. */
  providerLocked?: boolean;
}

/** T025 — create a draft plan (optionally from a visit) or edit an existing plan's header fields. */
export function PlanFormDialog({ open, patientId, encounterId, plan, onClose, onSaved, pricesLocked = false, providerLocked = false }: PlanFormDialogProps) {
  const { t, i18n } = useTranslation();
  const units = useCurrency();
  const navigate = useNavigate();
  const toast = useToast();
  const form = useFieldErrors();
  const [saving, setSaving] = useState(false);
  const [providers, setProviders] = useState<providersApi.Provider[]>([]);
  const [draft, setDraft] = useState({ title: '', description: '', notes: '', provider_id: '', total_discount: '' });

  useEffect(() => {
    providersApi.list().then(setProviders).catch(() => setProviders([]));
  }, []);

  useEffect(() => {
    form.reset();
    setDraft(
      plan
        ? { title: plan.title, description: plan.description ?? '', notes: plan.notes ?? '', provider_id: plan.provider.id, total_discount: String(Number(plan.total_discount)) }
        : { title: '', description: '', notes: '', provider_id: '', total_discount: '' }
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan, open]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    form.reset();
    try {
      if (plan) {
        // 013 B011-5: send only what changed — an unchanged provider or discount must not trip change control.
        const discount = draft.total_discount === '' ? 0 : Number(draft.total_discount);
        const updated = await treatmentPlansApi.update(plan.id, {
          ...(plan.updated_at ? { expected_updated_at: plan.updated_at } : {}),
          title: draft.title,
          description: draft.description || undefined,
          notes: draft.notes || undefined,
          ...(draft.provider_id && draft.provider_id !== plan.provider.id ? { provider_id: draft.provider_id } : {}),
          ...(discount !== Number(plan.total_discount) ? { total_discount: discount } : {}),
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
        // 014 P6 (S011-1): a plan is built phase by phase — start it with the first one (as PlanTeethDialog chains calls).
        try {
          await treatmentPlansApi.addPhase(created.id, { name: t('treatment_plan.default_phase_name', { n: 1 }) });
        } catch {
          toast.show({ variant: 'warning', message: t('treatment_plan.first_phase_failed') });
        }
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
          disabled={!!plan && providerLocked}
          error={form.fieldErrors.provider_id}
          onChange={(e) => setDraft({ ...draft, provider_id: e.target.value })}
          options={[{ value: '', label: '—' }, ...providers.map((p) => ({ value: p.id, label: providerName(p, i18n.language) }))]}
        />
        {plan && (
          <Input
            type="number"
            name="total_discount"
            dir="ltr"
            min={0}
            step={units.step}
            label={t('treatment_plan.totals.discount')}
            value={draft.total_discount}
            disabled={pricesLocked}
            hint={pricesLocked ? t('treatment_plan.hints.prices_locked') : undefined}
            error={form.fieldErrors.total_discount}
            onChange={(e) => setDraft({ ...draft, total_discount: e.target.value })}
          />
        )}
        <SuggestedTextarea suggestions="plan_notes" name="description" label={t('treatment_plan.description')} value={draft.description} onValueChange={(description) => setDraft({ ...draft, description })} rows={2} />
        <SuggestedTextarea suggestions="plan_notes" name="notes" label={t('treatment_plan.notes')} value={draft.notes} onValueChange={(notes) => setDraft({ ...draft, notes })} rows={2} />
      </form>
    </Modal>
  );
}

export default PlanFormDialog;
