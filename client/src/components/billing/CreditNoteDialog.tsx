import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import * as invoicesApi from '../../api/invoices';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { formatMoney } from '../../utils/money';
import { Alert, Button, Input, Modal, SegmentedControl, Select } from '../ui';
import { SuggestedTextarea } from '../text-suggestions/SuggestedTextarea';
import { useCurrency } from '../../hooks/useCurrency';

export interface CreditNoteDialogProps {
  open: boolean;
  invoice: invoicesApi.Invoice | null;
  /** A procedure to credit, already chosen (the cancelled-procedure prompt). */
  procedureId?: string | null;
  onClose: () => void;
  onSaved: (note: invoicesApi.RecordedCreditNote | invoicesApi.ManualCreditRequest | import('../../api/returns').ReturnRequest) => void;
}

type Mode = 'procedure' | 'amount';

/**
 * 022 US7 (contracts/ui.md *CreditNoteDialog*; MVP v1.17 §12 rules 20-21): a credit note for one billed procedure (its
 * amounts are taken from the line) or for amounts per share. Opened with a procedure and invoice, *Save* is the second click.
 */
export function CreditNoteDialog({ open, invoice, procedureId, onClose, onSaved }: CreditNoteDialogProps) {
  const { t, i18n } = useTranslation();
  const units = useCurrency();
  const [mode, setMode] = useState<Mode>('amount');
  const [procedure, setProcedure] = useState('');
  const [patientAmount, setPatientAmount] = useState('');
  const [insurerAmount, setInsurerAmount] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const attempt = useRef<{ fingerprint: string; key: string } | null>(null);
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();

  // Procedure lines not credited yet.
  const creditable = useMemo(() => {
    const credited = new Set((invoice?.credit_notes ?? []).map((c) => c.procedure_id));
    return (invoice?.items ?? []).filter((i) => i.procedure_id && !credited.has(i.procedure_id));
  }, [invoice]);

  useEffect(() => {
    if (!open) return;
    reset();
    const chosen = procedureId && creditable.some((i) => i.procedure_id === procedureId) ? procedureId : '';
    setMode(chosen ? 'procedure' : 'amount');
    setProcedure(chosen || creditable[0]?.procedure_id || '');
    setPatientAmount('');
    setInsurerAmount('');
    setReason(chosen ? t('creditNote.default_reason') : '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, invoice?.id, procedureId]);

  const money = (value: string) => formatMoney(value, invoice?.currency ?? 'SAR', i18n.language);
  const line = creditable.find((i) => i.procedure_id === procedure);
  const lineAmount = line ? units.fixed(Number(line.patient_share) + Number(line.patient_tax) + Number(line.insurer_share) + Number(line.insurer_tax)) : null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving || !invoice) return;
    setSaving(true);
    reset();
    try {
      const input = mode === 'procedure'
        ? { reason: reason.trim(), procedure_id: procedure }
        : { reason: reason.trim(), patient_amount: patientAmount || null, insurer_amount: insurerAmount || null };
      const fingerprint = JSON.stringify([invoice.id, input]);
      if (attempt.current?.fingerprint !== fingerprint) attempt.current = { fingerprint, key: globalThis.crypto.randomUUID() };
      const note = await invoicesApi.createCreditNote(invoice.id, input, attempt.current.key);
      attempt.current = null;
      onSaved(note);
    } catch (err) {
      setFromError(err);
    } finally {
      setSaving(false);
    }
  };

  const modes = [
    ...(creditable.length > 0 ? [{ value: 'procedure' as const, label: t('creditNote.mode.procedure') }] : []),
    { value: 'amount' as const, label: t('creditNote.mode.amount') },
  ];

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('creditNote.create_title')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" form="credit-note-form" isLoading={saving} disabled={!invoice}>{t('creditNote.save')}</Button>
        </>
      }
    >
      <form id="credit-note-form" onSubmit={submit} noValidate className="flex flex-col gap-ds-4">
        {banner && <Alert variant="error">{banner}</Alert>}
        {modes.length > 1 && <SegmentedControl name="credit-note-mode" label={t('creditNote.mode.label')} value={mode} onChange={(v) => v && setMode(v)} options={modes} />}
        {mode === 'procedure' ? (
          <>
            <Select
              name="procedure_id"
              label={t('creditNote.procedure')}
              value={procedure}
              error={fieldErrors.procedure_id}
              onChange={(e) => setProcedure(e.target.value)}
              options={creditable.map((i) => ({ value: i.procedure_id as string, label: i.description }))}
            />
            {lineAmount && <p className="text-sm text-text-secondary">{t('creditNote.line_amount', { amount: money(lineAmount) })}</p>}
          </>
        ) : (
          <>
            <Input
              name="patient_amount"
              label={t('creditNote.patient_amount')}
              type="number"
              min="0"
              step={units.step}
              inputMode="decimal"
              dir="ltr"
              value={patientAmount}
              error={fieldErrors.patient_amount}
              onChange={(e) => {
                setPatientAmount(e.target.value);
                clearField('patient_amount');
              }}
            />
            {invoice && Number(invoice.insurer_total) > 0 && (
              <Input
                name="insurer_amount"
                label={t('creditNote.insurer_amount')}
                type="number"
                min="0"
                step={units.step}
                inputMode="decimal"
                dir="ltr"
                value={insurerAmount}
                error={fieldErrors.insurer_amount}
                onChange={(e) => {
                  setInsurerAmount(e.target.value);
                  clearField('insurer_amount');
                }}
              />
            )}
          </>
        )}
        <SuggestedTextarea
          suggestions="billing_notes"
          name="reason"
          label={t('invoice.reason')}
          required
          maxLength={500}
          value={reason}
          error={fieldErrors.reason}
          onValueChange={(text) => {
            setReason(text);
            clearField('reason');
          }}
        />
      </form>
    </Modal>
  );
}

export default CreditNoteDialog;
