import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import * as treatmentPlansApi from '../../api/treatment-plans';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { Alert, Button, Modal } from '../ui';
import { SuggestedTextarea } from '../text-suggestions/SuggestedTextarea';

export interface CancelPlanDialogProps {
  open: boolean;
  planId: string;
  onClose: () => void;
  onSaved: () => void;
}

/** T032 — cancel a plan, requiring a 3-500 char reason. */
export function CancelPlanDialog({ open, planId, onClose, onSaved }: CancelPlanDialogProps) {
  const { t } = useTranslation();
  const form = useFieldErrors();
  const [saving, setSaving] = useState(false);
  const [reason, setReason] = useState('');

  useEffect(() => {
    form.reset();
    setReason('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    form.reset();
    try {
      await treatmentPlansApi.cancel(planId, reason);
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
      title={t('treatment_plan.dialog.cancel_title')}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" form="cancel-plan-form" variant="danger" isLoading={saving}>{t('treatment_plan.actions.cancel')}</Button>
        </>
      }
    >
      <form id="cancel-plan-form" onSubmit={submit} className="space-y-ds-4" noValidate>
        {form.banner && <Alert variant="error">{form.banner}</Alert>}
        <SuggestedTextarea
          suggestions="cancellation_reason"
          name="reason"
          required
          minLength={3}
          maxLength={500}
          label={t('treatment_plan.dialog.cancel_reason')}
          value={reason}
          error={form.fieldErrors.reason}
          onValueChange={setReason}
          rows={3}
        />
      </form>
    </Modal>
  );
}

export default CancelPlanDialog;
