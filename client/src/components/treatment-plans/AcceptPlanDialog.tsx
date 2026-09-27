import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import * as treatmentPlansApi from '../../api/treatment-plans';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { Alert, Button, Modal, Select, Textarea } from '../ui';

export interface AcceptPlanDialogProps {
  open: boolean;
  planId: string;
  onClose: () => void;
  onSaved: () => void;
}

/** T032 — accept a presented plan: acknowledgment method + optional note. */
export function AcceptPlanDialog({ open, planId, onClose, onSaved }: AcceptPlanDialogProps) {
  const { t } = useTranslation();
  const form = useFieldErrors();
  const [saving, setSaving] = useState(false);
  const [method, setMethod] = useState<treatmentPlansApi.AcknowledgmentMethod>('verbal');
  const [note, setNote] = useState('');

  useEffect(() => {
    form.reset();
    setMethod('verbal');
    setNote('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    form.reset();
    try {
      await treatmentPlansApi.accept(planId, { acknowledgment_method: method, acknowledgment_note: note || undefined });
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
      title={t('treatment_plan.dialog.accept_title')}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" form="accept-plan-form" isLoading={saving}>{t('treatment_plan.actions.accept_plan')}</Button>
        </>
      }
    >
      <form id="accept-plan-form" onSubmit={submit} className="space-y-ds-4" noValidate>
        {form.banner && <Alert variant="error">{form.banner}</Alert>}
        <Select
          name="acknowledgment_method"
          label={t('treatment_plan.acknowledgment')}
          value={method}
          error={form.fieldErrors.acknowledgment_method}
          onChange={(e) => setMethod(e.target.value as treatmentPlansApi.AcknowledgmentMethod)}
          options={treatmentPlansApi.ACKNOWLEDGMENT_METHODS.map((m) => ({ value: m, label: t(`treatment_plan.acknowledgment_method.${m}`) }))}
        />
        <Textarea
          name="acknowledgment_note"
          label={t('treatment_plan.dialog.acknowledgment_note')}
          value={note}
          error={form.fieldErrors.acknowledgment_note}
          onChange={(e) => setNote(e.target.value)}
          rows={3}
        />
      </form>
    </Modal>
  );
}

export default AcceptPlanDialog;
