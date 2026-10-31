import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import * as treatmentPlansApi from '../../api/treatment-plans';
import { ApiError } from '../../api/client';
import * as documentsApi from '../../api/documents';
import { usePermissions } from '../../hooks/usePermissions';
import { ACCEPT, precheck } from '../documents/documents';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { Alert, Button, FilePicker, Input, Modal, SegmentedControl } from '../ui';
import { useCurrency } from '../../hooks/useCurrency';
import { fromMinor, toMinor } from '../../utils/currencyUnits';
import { SuggestedTextarea } from '../text-suggestions/SuggestedTextarea';

export interface AcceptPlanDialogProps {
  open: boolean;
  planId: string;
  /** 015 R15: the patient the signed form is filed under, and the plan number for its title. */
  patientId: string;
  planNumber: string;
  onClose: () => void;
  onSaved: () => void;
  /** 057 (MVP v1.57 §11): the plan's total and phases - offers *Pricing* (per session / fixed price). */
  pricing?: { total: string; phases: { id: string; name: string; total: string }[] };
}

/** T032 + 015 R15 — accept a presented plan: acknowledgment method + optional note, and (signed) the filed form. */
/** The agreed total split over the phases in proportion to their prices, the remainder on the last (equal parts when nothing is priced). */
const splitByPhase = (total: string, phases: { id: string; total: string }[], digits: number) => {
  const agreed = toMinor(total || '0', digits);
  const weights = phases.map((p) => toMinor(p.total, digits));
  const all = weights.reduce((x, y) => x + y, 0);
  const parts = phases.map((_, i) => Math.floor(all > 0 ? (agreed * weights[i]) / all : agreed / Math.max(phases.length, 1)));
  if (parts.length > 0) parts[parts.length - 1] += agreed - parts.reduce((x, y) => x + y, 0);
  return Object.fromEntries(phases.map((p, i) => [p.id, fromMinor(parts[i], digits)]));
};

export function AcceptPlanDialog({ open, planId, patientId, planNumber, onClose, onSaved, pricing }: AcceptPlanDialogProps) {
  const { t } = useTranslation();
  const units = useCurrency();
  const [mode, setMode] = useState<treatmentPlansApi.PricingMode>('per_session');
  const [agreedTotal, setAgreedTotal] = useState('');
  const [schedule, setSchedule] = useState<treatmentPlansApi.BillingSchedule>('full');
  const [phaseAmounts, setPhaseAmounts] = useState<Record<string, string>>({});
  const [amountsEdited, setAmountsEdited] = useState(false);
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
    setMode('per_session');
    setSchedule('full');
    setAgreedTotal(pricing?.total ?? '');
    setPhaseAmounts(pricing ? splitByPhase(pricing.total, pricing.phases, units.digits) : {});
    setAmountsEdited(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const phaseSum = pricing ? pricing.phases.reduce((sum, p) => sum + toMinor(phaseAmounts[p.id] || '0', units.digits), 0) : 0;
  const sumMatches = !pricing || phaseSum === toMinor(agreedTotal || '0', units.digits);

  const chooseFile = (files: File[]) => {
    const picked = files[0] ?? null;
    const problem = picked ? precheck(picked) : null;
    setFileError(problem ? t(`documents.errors.${problem}`) : null);
    setFile(problem ? null : picked);
    setUploadedId(null);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    form.reset();
    if (pricing && mode === 'fixed_plan' && schedule === 'by_phase' && !sumMatches) {
      form.setFromError(new ApiError(400, t('errors.validation_failed'), { phase_amounts: t('planAgreement.sum_mismatch') }));
      return;
    }
    setSaving(true);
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
          // 057: nothing chosen = per session, as before; a fixed price carries its total and its schedule.
          ...(pricing && mode === 'fixed_plan'
            ? {
                pricing_mode: 'fixed_plan' as const,
                agreed_total: agreedTotal,
                billing_schedule: schedule,
                ...(schedule === 'by_phase' ? { phase_amounts: pricing.phases.map((p) => ({ phase_id: p.id, amount: phaseAmounts[p.id] || '0' })) } : {}),
              }
            : {}),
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
        {pricing && (
          <div className="space-y-ds-3 rounded-md border border-border p-ds-3" data-testid="pricing-choice">
            <SegmentedControl
              name="pricing_mode"
              label={t('planAgreement.pricing')}
              value={mode}
              onChange={(v) => v && setMode(v)}
              options={[
                { value: 'per_session', label: t('planAgreement.mode.per_session') },
                { value: 'fixed_plan', label: t('planAgreement.mode.fixed_plan') },
              ]}
            />
            <p className="text-sm text-text-secondary">{t(mode === 'fixed_plan' ? 'planAgreement.fixed_hint' : 'planAgreement.per_session_hint')}</p>
            {mode === 'fixed_plan' && (
              <>
                <Input
                  type="number"
                  dir="ltr"
                  inputMode="decimal"
                  name="agreed_total"
                  min="0"
                  step={units.step}
                  label={t('planAgreement.agreed_total_label', { currency: units.currency })}
                  value={agreedTotal}
                  error={form.fieldErrors.agreed_total}
                  onChange={(e) => {
                    setAgreedTotal(e.target.value);
                    if (!amountsEdited && pricing) setPhaseAmounts(splitByPhase(e.target.value, pricing.phases, units.digits));
                    form.clearField('agreed_total');
                  }}
                />
                <SegmentedControl
                  name="billing_schedule"
                  label={t('planAgreement.schedule')}
                  value={schedule}
                  onChange={(v) => v && setSchedule(v)}
                  options={[
                    { value: 'full', label: t('planAgreement.schedule_full') },
                    { value: 'by_phase', label: t('planAgreement.schedule_by_phase') },
                  ]}
                />
                {schedule === 'by_phase' && (
                  <div className="space-y-ds-2">
                    {pricing.phases.map((p, index) => (
                      <Input
                        key={p.id}
                        type="number"
                        dir="ltr"
                        inputMode="decimal"
                        name={`phase-amount-${p.id}`}
                        min="0"
                        step={units.step}
                        label={`${index + 1}. ${p.name}`}
                        value={phaseAmounts[p.id] ?? ''}
                        onChange={(e) => {
                          setAmountsEdited(true);
                          setPhaseAmounts((current) => ({ ...current, [p.id]: e.target.value }));
                          form.clearField('phase_amounts');
                        }}
                      />
                    ))}
                    <p className={sumMatches ? 'text-sm text-text-secondary' : 'text-sm text-danger-text'} data-testid="phase-sum">
                      {t('planAgreement.running_sum', { sum: fromMinor(phaseSum, units.digits), total: fromMinor(toMinor(agreedTotal || '0', units.digits), units.digits) })}
                    </p>
                    {form.fieldErrors.phase_amounts && <p className="text-sm text-danger-text">{form.fieldErrors.phase_amounts}</p>}
                  </div>
                )}
              </>
            )}
          </div>
        )}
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
