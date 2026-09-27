import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import * as treatmentPlansApi from '../../api/treatment-plans';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { Alert, Button, Input, Modal } from '../ui';
import { localToday as today } from '../../utils/date';

export interface CompleteItemDialogProps {
  open: boolean;
  itemId: string;
  onClose: () => void;
  onSaved: () => void;
}

/** T039 — manual completion by date (linking an existing procedure stays API-only, contract). */
export function CompleteItemDialog({ open, itemId, onClose, onSaved }: CompleteItemDialogProps) {
  const { t } = useTranslation();
  const form = useFieldErrors();
  const [saving, setSaving] = useState(false);
  const [date, setDate] = useState(today());

  useEffect(() => {
    form.reset();
    setDate(today());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    form.reset();
    try {
      await treatmentPlansApi.completeItem(itemId, { completed_date: date });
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
      title={t('treatment_plan.dialog.complete_title')}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" form="complete-item-form" isLoading={saving}>{t('treatment_plan.actions.mark_completed')}</Button>
        </>
      }
    >
      <form id="complete-item-form" onSubmit={submit} className="space-y-ds-4" noValidate>
        {form.banner && <Alert variant="error">{form.banner}</Alert>}
        <Input
          type="date"
          name="completed_date"
          label={t('treatment_plan.dialog.completed_date')}
          value={date}
          max={today()}
          error={form.fieldErrors.completed_date}
          onChange={(e) => setDate(e.target.value)}
        />
      </form>
    </Modal>
  );
}

export default CompleteItemDialog;
