import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import * as invoicesApi from '../../api/invoices';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { Alert, Button, Modal } from '../ui';
import { SuggestedTextarea } from '../text-suggestions/SuggestedTextarea';

export interface NoChargeDialogProps {
  open: boolean;
  /** The completed visit being waived (number and patient name, for the sentence above the reason). */
  visit: { id: string; encounter_number: string; patient: string } | null;
  onClose: () => void;
  onSaved: (result: invoicesApi.NoChargeResult | invoicesApi.VisitWaiverRequestResult) => void;
}

/**
 * MVP v1.17 §12 rule 27 (revised 2026-10-08): *Mark no charge* — a completed visit with no invoice is waived with a required reason
 * (Invoices Update; the server checks the 3-500 characters, the visit and the grant again). One dialog: the reason and *Save*.
 */
export function NoChargeDialog({ open, visit, onClose, onSaved }: NoChargeDialogProps) {
  const { t } = useTranslation();
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();

  useEffect(() => {
    if (!open) return;
    reset();
    setNote('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, visit?.id]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving || !visit) return;
    setSaving(true);
    reset();
    try {
      onSaved(await invoicesApi.markNoCharge(visit.id, note.trim()));
    } catch (err) {
      setFromError(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('billing.no_charge.dialog_title')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" form="no-charge-form" isLoading={saving} disabled={!visit}>{t('billing.no_charge.mark')}</Button>
        </>
      }
    >
      <form id="no-charge-form" onSubmit={submit} noValidate className="flex flex-col gap-ds-4">
        {banner && <Alert variant="error">{banner}</Alert>}
        {visit && <p className="text-sm text-text-secondary">{t('billing.no_charge.dialog_intro', { visit: visit.encounter_number, patient: visit.patient })}</p>}
        <SuggestedTextarea
          suggestions="billing_notes"
          name="note"
          label={t('billing.no_charge.note')}
          hint={t('billing.no_charge.note_hint')}
          required
          maxLength={500}
          rows={3}
          value={note}
          error={fieldErrors.note}
          onValueChange={(text) => {
            setNote(text);
            clearField('note');
          }}
        />
      </form>
    </Modal>
  );
}

export default NoChargeDialog;
