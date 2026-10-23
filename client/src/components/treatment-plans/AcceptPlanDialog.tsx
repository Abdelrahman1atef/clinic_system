import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import * as treatmentPlansApi from '../../api/treatment-plans';
import * as documentsApi from '../../api/documents';
import { usePermissions } from '../../hooks/usePermissions';
import { ACCEPT, precheck } from '../documents/documents';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { Alert, Button, FilePicker, Modal, SegmentedControl } from '../ui';
import { SuggestedTextarea } from '../text-suggestions/SuggestedTextarea';

export interface AcceptPlanDialogProps {
  open: boolean;
  planId: string;
  /** 015 R15: the patient the signed form is filed under, and the plan number for its title. */
  patientId: string;
  planNumber: string;
  onClose: () => void;
  onSaved: () => void;
}

/** T032 + 015 R15 — accept a presented plan: acknowledgment method + optional note, and (signed) the filed form. */
export function AcceptPlanDialog({ open, planId, patientId, planNumber, onClose, onSaved }: AcceptPlanDialogProps) {
  const { t } = useTranslation();
  const form = useFieldErrors();
  const [saving, setSaving] = useState(false);
  const [method, setMethod] = useState<treatmentPlansApi.AcknowledgmentMethod>('verbal');
  const [note, setNote] = useState('');
  const { can } = usePermissions();
  const canFile = can('documents', 'upload');
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  // Set once the form is uploaded, so a refused accept can be retried without uploading again.
  const [uploadedId, setUploadedId] = useState<string | null>(null);
  const [acceptFailed, setAcceptFailed] = useState(false);

  useEffect(() => {
    form.reset();
    setMethod('verbal');
    setNote('');
    setFile(null);
    setFileError(null);
    setUploadedId(null);
    setAcceptFailed(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const chooseFile = (files: File[]) => {
    const picked = files[0] ?? null;
    const problem = picked ? precheck(picked) : null;
    setFileError(problem ? t(`documents.errors.${problem}`) : null);
    setFile(problem ? null : picked);
    setUploadedId(null);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    form.reset();
    try {
      let documentId = uploadedId;
      if (method === 'signed' && canFile && file && !documentId) {
        const body = new FormData();
        body.append('file', file);
        body.append('patient_id', patientId);
        body.append('category', 'consent_form');
        body.append('title', t('treatment_plan.acceptance_form_title', { number: planNumber }));
        try {
          documentId = (await documentsApi.upload(body)).id;
          setUploadedId(documentId);
        } catch (err) {
          // Nothing is accepted when the form could not be filed.
          form.setFromError(err);
          return;
        }
      }
      try {
        await treatmentPlansApi.accept(planId, {
          acknowledgment_method: method,
          acknowledgment_note: note || undefined,
          ...(method === 'signed' && documentId ? { acknowledgment_document_id: documentId } : {}),
        });
        onSaved();
      } catch (err) {
        setAcceptFailed(true);
        form.setFromError(err);
      }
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
          <Button type="submit" form="accept-plan-form" isLoading={saving}>{acceptFailed ? t('treatment_plan.retry_accept') : t('treatment_plan.actions.accept_plan')}</Button>
        </>
      }
    >
      <form id="accept-plan-form" onSubmit={submit} className="space-y-ds-4" noValidate>
        {form.banner && <Alert variant="error">{form.banner}</Alert>}
        <SegmentedControl
          name="acknowledgment_method"
          label={t('treatment_plan.acknowledgment')}
          value={method}
          error={form.fieldErrors.acknowledgment_method}
          onChange={(v) => v && setMethod(v)}
          options={treatmentPlansApi.ACKNOWLEDGMENT_METHODS.map((m) => ({ value: m, label: t(`treatment_plan.acknowledgment_method.${m}`) }))}
        />
        {method === 'signed' && canFile && (
          <div className="space-y-ds-2">
            <FilePicker name="acknowledgment-file" label={t('treatment_plan.signed_file')} accept={ACCEPT} error={fileError ?? form.fieldErrors.acknowledgment_document_id} onFiles={chooseFile} />
            {file && <p className="text-sm text-text-secondary" dir="ltr">{file.name}</p>}
          </div>
        )}
        <SuggestedTextarea
          suggestions="plan_notes"
          name="acknowledgment_note"
          label={t('treatment_plan.dialog.acknowledgment_note')}
          value={note}
          error={form.fieldErrors.acknowledgment_note}
          onValueChange={setNote}
          rows={3}
        />
      </form>
    </Modal>
  );
}

export default AcceptPlanDialog;
