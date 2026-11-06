import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import * as costsApi from '../../api/additional-costs';
import * as documentsApi from '../../api/documents';
import * as servicesApi from '../../api/services';
import { usePermissions } from '../../hooks/usePermissions';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { useCurrency } from '../../hooks/useCurrency';
import { formatMoney } from '../../utils/money';
import { ACCEPT, precheck } from '../documents/documents';
import { Alert, Button, FilePicker, Input, Modal, Select, SegmentedControl } from '../ui';
import { SuggestedTextarea } from '../text-suggestions/SuggestedTextarea';

/**
 * 058 (MVP v1.58 §11 rules 23-26): the three steps of an additional cost, one dialog each - the doctor's request, the recording of the
 * patient's consent (who consented and how, with the signed paper when there is one) and the financial decision.
 */

export interface RequestDialogProps {
  open: boolean;
  planId: string;
  onClose: () => void;
  onSaved: (cost: costsApi.AdditionalCost) => void;
}

export function RequestAdditionalCostDialog({ open, planId, onClose, onSaved }: RequestDialogProps) {
  const { t } = useTranslation();
  const units = useCurrency();
  const [kind, setKind] = useState<costsApi.AdditionalCostKind>('extra_procedure');
  const [serviceId, setServiceId] = useState('');
  const [tooth, setTooth] = useState('');
  const [description, setDescription] = useState('');
  const [reason, setReason] = useState('');
  const [amount, setAmount] = useState('');
  const [services, setServices] = useState<servicesApi.Service[]>([]);
  const [saving, setSaving] = useState(false);
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();

  useEffect(() => {
    if (!open) return;
    reset();
    setKind('extra_procedure');
    setServiceId('');
    setTooth('');
    setDescription('');
    setReason('');
    setAmount('');
    void servicesApi.list({ status: 'active' }).then((res) => setServices(res.items)).catch(() => setServices([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    reset();
    try {
      onSaved(
        await costsApi.request(planId, {
          kind,
          service_id: serviceId || null,
          tooth_number: tooth ? Number(tooth) : null,
          description: description.trim() || null,
          clinical_reason: reason.trim(),
          proposed_amount: amount,
        })
      );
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
      title={t('additionalCosts.request_title')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" form="additional-cost-request-form" isLoading={saving}>{t('additionalCosts.request_save')}</Button>
        </>
      }
    >
      <form id="additional-cost-request-form" onSubmit={submit} noValidate className="flex flex-col gap-ds-4">
        {banner && <Alert variant="error">{banner}</Alert>}
        <p className="text-sm text-text-secondary">{t('additionalCosts.request_hint')}</p>
        <SegmentedControl
          name="kind"
          label={t('additionalCosts.kind_label')}
          value={kind}
          error={fieldErrors.kind}
          onChange={(v) => v && setKind(v)}
          options={costsApi.ADDITIONAL_COST_KINDS.map((k) => ({ value: k, label: t(`additionalCosts.kind.${k}`) }))}
        />
        <Select
          name="service_id"
          label={t('additionalCosts.service')}
          value={serviceId}
          error={fieldErrors.service_id}
          onChange={(e) => setServiceId(e.target.value)}
          options={[{ value: '', label: t('additionalCosts.no_service') }, ...services.map((s) => ({ value: s.id, label: s.name }))]}
        />
        <Input
          name="tooth_number"
          label={t('additionalCosts.tooth')}
          type="number"
          min="1"
          max="85"
          dir="ltr"
          inputMode="numeric"
          value={tooth}
          error={fieldErrors.tooth_number}
          onChange={(e) => {
            setTooth(e.target.value);
            clearField('tooth_number');
          }}
        />
        <Input
          name="description"
          label={t('additionalCosts.description')}
          maxLength={300}
          value={description}
          error={fieldErrors.description}
          onChange={(e) => setDescription(e.target.value)}
        />
        <SuggestedTextarea
          suggestions="clinical_notes"
          name="clinical_reason"
          label={t('additionalCosts.reason')}
          hint={t('additionalCosts.reason_hint')}
          required
          maxLength={1000}
          value={reason}
          error={fieldErrors.clinical_reason}
          onValueChange={(text) => {
            setReason(text);
            clearField('clinical_reason');
          }}
        />
        <Input
          name="proposed_amount"
          label={t('additionalCosts.amount')}
          type="number"
          min="0"
          step={units.step}
          inputMode="decimal"
          dir="ltr"
          required
          value={amount}
          error={fieldErrors.proposed_amount}
          onChange={(e) => {
            setAmount(e.target.value);
            clearField('proposed_amount');
          }}
        />
      </form>
    </Modal>
  );
}

export interface ConsentDialogProps {
  open: boolean;
  cost: costsApi.AdditionalCost | null;
  onClose: () => void;
  onSaved: (cost: costsApi.AdditionalCost) => void;
}

export function RecordConsentDialog({ open, cost, onClose, onSaved }: ConsentDialogProps) {
  const { t, i18n } = useTranslation();
  const { can } = usePermissions();
  const canFile = can('documents', 'upload');
  const [outcome, setOutcome] = useState<costsApi.ConsentOutcome>('agreed');
  const [givenBy, setGivenBy] = useState<costsApi.ConsentGivenBy>('patient');
  const [giverName, setGiverName] = useState('');
  const [method, setMethod] = useState<costsApi.ConsentMethod>('in_person');
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [uploadedId, setUploadedId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();

  useEffect(() => {
    if (!open) return;
    reset();
    setOutcome('agreed');
    setGivenBy('patient');
    setGiverName('');
    setMethod('in_person');
    setFile(null);
    setFileError(null);
    setUploadedId(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, cost?.id]);

  const chooseFile = (files: File[]) => {
    const picked = files[0] ?? null;
    const problem = picked ? precheck(picked) : null;
    setFileError(problem ? t(`documents.errors.${problem}`) : null);
    setFile(problem ? null : picked);
    setUploadedId(null);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving || !cost) return;
    setSaving(true);
    reset();
    try {
      let documentId = uploadedId;
      if (canFile && file && !documentId) {
        const body = new FormData();
        body.append('file', file);
        body.append('patient_id', cost.plan.patient.id);
        body.append('category', 'consent_form');
        body.append('title', t('additionalCosts.consent_form_title', { number: cost.plan.plan_number }));
        try {
          documentId = (await documentsApi.upload(body)).id;
          setUploadedId(documentId);
        } catch (err) {
          // Nothing is recorded when the signed paper could not be filed.
          setFromError(err);
          return;
        }
      }
      onSaved(
        await costsApi.recordConsent(cost.id, {
          outcome,
          given_by: givenBy,
          giver_name: givenBy === 'guardian' ? giverName.trim() : null,
          method,
          document_id: documentId,
        })
      );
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
      title={t('additionalCosts.consent_title')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" form="additional-cost-consent-form" isLoading={saving} disabled={!cost}>{t('additionalCosts.consent_save')}</Button>
        </>
      }
    >
      <form id="additional-cost-consent-form" onSubmit={submit} noValidate className="flex flex-col gap-ds-4">
        {banner && <Alert variant="error">{banner}</Alert>}
        {cost && <p className="text-sm text-text-secondary">{t('additionalCosts.consent_of', { patient: cost.plan.patient.name, amount: formatMoney(cost.proposed_amount, cost.currency, i18n.language) })}</p>}
        <SegmentedControl
          name="outcome"
          label={t('additionalCosts.outcome_label')}
          value={outcome}
          error={fieldErrors.outcome}
          onChange={(v) => v && setOutcome(v)}
          options={[
            { value: 'agreed', label: t('additionalCosts.outcome.agreed') },
            { value: 'declined', label: t('additionalCosts.outcome.declined') },
          ]}
        />
        <SegmentedControl
          name="given_by"
          label={t('additionalCosts.given_by_label')}
          value={givenBy}
          error={fieldErrors.given_by}
          onChange={(v) => v && setGivenBy(v)}
          options={[
            { value: 'patient', label: t('additionalCosts.given_by.patient') },
            { value: 'guardian', label: t('additionalCosts.given_by.guardian') },
          ]}
        />
        {givenBy === 'guardian' && (
          <Input
            name="giver_name"
            label={t('additionalCosts.giver_name')}
            required
            maxLength={120}
            value={giverName}
            error={fieldErrors.giver_name}
            onChange={(e) => {
              setGiverName(e.target.value);
              clearField('giver_name');
            }}
          />
        )}
        <SegmentedControl
          name="method"
          label={t('additionalCosts.method_label')}
          value={method}
          error={fieldErrors.method}
          onChange={(v) => v && setMethod(v)}
          options={costsApi.CONSENT_METHODS.map((m) => ({ value: m, label: t(`additionalCosts.method.${m}`) }))}
        />
        {canFile && (
          <div className="space-y-ds-2">
            <FilePicker name="consent-file" label={t('additionalCosts.signed_file')} accept={ACCEPT} error={fileError ?? fieldErrors.document_id} onFiles={chooseFile} />
            {file && <p className="text-sm text-text-secondary" dir="ltr">{file.name}</p>}
          </div>
        )}
        <p className="text-sm text-text-secondary">{t('additionalCosts.recorder_note')}</p>
      </form>
    </Modal>
  );
}

export interface DecisionDialogProps {
  open: boolean;
  cost: costsApi.AdditionalCost | null;
  /** Which button opened it. */
  decision: costsApi.FinancialDecision;
  onClose: () => void;
  onSaved: (cost: costsApi.AdditionalCost) => void;
}

export function DecisionDialog({ open, cost, decision, onClose, onSaved }: DecisionDialogProps) {
  const { t, i18n } = useTranslation();
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();

  useEffect(() => {
    if (!open) return;
    reset();
    setNote('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, cost?.id, decision]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving || !cost) return;
    setSaving(true);
    reset();
    try {
      onSaved(await costsApi.decide(cost.id, { decision, note: note.trim() || null }));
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
      title={t(decision === 'approved' ? 'additionalCosts.approve_title' : 'additionalCosts.reject_title')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" form="additional-cost-decision-form" variant={decision === 'approved' ? 'primary' : 'danger'} isLoading={saving} disabled={!cost}>
            {t(decision === 'approved' ? 'additionalCosts.approve' : 'additionalCosts.reject')}
          </Button>
        </>
      }
    >
      <form id="additional-cost-decision-form" onSubmit={submit} noValidate className="flex flex-col gap-ds-4">
        {banner && <Alert variant="error">{banner}</Alert>}
        {cost && <p className="text-sm text-text-secondary">{t('additionalCosts.decision_of', { patient: cost.plan.patient.name, amount: formatMoney(cost.proposed_amount, cost.currency, i18n.language) })}</p>}
        <SuggestedTextarea
          suggestions="billing_notes"
          name="note"
          label={decision === 'rejected' ? t('additionalCosts.note_required') : t('additionalCosts.note')}
          required={decision === 'rejected'}
          maxLength={500}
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
