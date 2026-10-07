import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { CheckCircle2 } from 'lucide-react';
import * as invoicesApi from '../../api/invoices';
import * as paymentsApi from '../../api/payments';
import { useAuth } from '../../context/AuthContext';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { formatMoney } from '../../utils/money';
import { Alert, Button, Input, Modal, SegmentedControl, Skeleton, Textarea } from '../ui';
import { ReportMenu } from '../reports/ReportMenu';
import { loadOrganizationHeader, patientHeaderOf, printPdf } from './reportHeaders';
import { invoiceLabel, personName } from './status';

export interface PaymentDialogProps {
  open: boolean;
  invoiceId: string;
  /** The invoice when the caller has it already (the invoice page); otherwise the dialog reads it. */
  invoice?: invoicesApi.Invoice | null;
  onClose: () => void;
  /** After a payment was saved (the dialog stays open on its receipt step until closed). */
  onSaved?: (payment: paymentsApi.RecordedPayment) => void;
}

/**
 * 022 US3 (contracts/ui.md *PaymentDialog*; MVP v1.17 §12 rule 19): take a payment on an issued invoice. The amount is
 * pre-filled with the patient balance and the method is *Cash*, so a full cash payment is one click on *Save*; the
 * receipt can be printed from the same dialog afterwards.
 */
export function PaymentDialog({ open, invoiceId, invoice: given, onClose, onSaved }: PaymentDialogProps) {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const [loaded, setLoaded] = useState<invoicesApi.Invoice | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<paymentsApi.PaymentMethod>('cash');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<paymentsApi.RecordedPayment | null>(null);
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();

  const invoice = given ?? loaded;

  // Opening starts a fresh payment: reads the invoice when it was not handed over, then pre-fills the balance.
  useEffect(() => {
    if (!open) return;
    reset();
    setSaved(null);
    setMethod('cash');
    setReference('');
    setNotes('');
    setLoadError(null);
    if (given) {
      setAmount(given.patient_balance);
      return;
    }
    setAmount('');
    setLoaded(null);
    let cancelled = false;
    invoicesApi
      .get(invoiceId)
      .then((inv) => {
        if (cancelled) return;
        setLoaded(inv);
        setAmount(inv.patient_balance);
      })
      .catch((err: { message?: string }) => !cancelled && setLoadError(err?.message ?? t('errors.unexpected')));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, invoiceId, given?.id]);

  const money = (value: string) => formatMoney(value, invoice?.currency ?? user?.organization?.currency ?? 'SAR', i18n.language);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving || !invoice) return;
    setSaving(true);
    reset();
    try {
      const recorded = await paymentsApi.create(invoiceId, {
        amount,
        payment_method: method,
        reference_number: reference.trim() || null,
        notes: notes.trim() || null,
      });
      setSaved(recorded);
      onSaved?.(recorded);
    } catch (err) {
      setFromError(err);
    } finally {
      setSaving(false);
    }
  };

  const buildReceipt = async () => {
    if (!invoice || !saved) throw new Error('nothing to print');
    const [{ buildReceiptReportBlob }, organization] = await Promise.all([
      import('../../reports/ReceiptReport'),
      loadOrganizationHeader(user?.organization, t('reports.tax_number')),
    ]);
    return buildReceiptReportBlob({
      payment: saved,
      invoice: { invoice_number: invoice.invoice_number, patient_balance: saved.invoice.patient_balance, currency: invoice.currency },
      patient: patientHeaderOf(invoice.patient),
      organization,
      rtl: i18n.language === 'ar',
      language: i18n.language,
      t,
    });
  };

  const methods = paymentsApi.PAYMENT_METHODS.map((m) => ({ value: m, label: t(`payment.method.${m}`) }));

  const footer = saved ? (
    <Button onClick={onClose}>{t('common.close')}</Button>
  ) : (
    <>
      <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
      <Button type="submit" form="payment-form" isLoading={saving} disabled={!invoice}>{t('payment.save')}</Button>
    </>
  );

  return (
    <Modal open={open} onClose={onClose} title={t('payment.record_title')} footer={footer}>
      {loadError && <Alert variant="error">{loadError}</Alert>}
      {!invoice && !loadError && <Skeleton className="h-24 w-full" />}
      {invoice && saved && (
        <div className="flex flex-col gap-ds-4" data-testid="payment-saved">
          <Alert variant="success">
            <span className="flex items-center gap-ds-2">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              {t('payment.recorded', { number: saved.payment_number, amount: money(saved.amount) })}
            </span>
          </Alert>
          <p className="text-md text-text">{t('payment.balance_now', { balance: money(saved.invoice.patient_balance) })}</p>
          <div>
            <ReportMenu
              label={t('payment.print_receipt')}
              kind="receipt"
              patientId={invoice.patient.id}
              subjectId={saved.id}
              encounterId={invoice.encounter?.id ?? null}
              fileName={`${saved.payment_number}.pdf`}
              buildPdfBlob={buildReceipt}
              onPrint={() => void printPdf(buildReceipt).catch(() => undefined)}
            />
          </div>
        </div>
      )}
      {invoice && !saved && (
        <form id="payment-form" onSubmit={submit} noValidate className="flex flex-col gap-ds-4">
          {banner && <Alert variant="error">{banner}</Alert>}
          <p className="text-sm text-text-secondary">
            {t('payment.for_invoice', { number: invoiceLabel(invoice, t('invoice.draft')), patient: personName(invoice.patient, i18n.language) })}
            {' · '}
            {t('payment.balance_due', { balance: money(invoice.patient_balance) })}
          </p>
          <Input
            name="amount"
            label={t('invoice.amount')}
            type="number"
            min="0"
            step="0.01"
            inputMode="decimal"
            dir="ltr"
            required
            value={amount}
            error={fieldErrors.amount}
            onChange={(e) => {
              setAmount(e.target.value);
              clearField('amount');
            }}
          />
          <SegmentedControl
            name="payment-method"
            label={t('invoice.method')}
            value={method}
            onChange={(v) => v && setMethod(v)}
            options={methods}
            error={fieldErrors.payment_method}
            wrap
          />
          <Input
            name="reference_number"
            label={t('payment.reference')}
            maxLength={100}
            value={reference}
            error={fieldErrors.reference_number}
            onChange={(e) => setReference(e.target.value)}
          />
          <Textarea name="notes" label={t('invoice.notes')} maxLength={2000} value={notes} error={fieldErrors.notes} onChange={(e) => setNotes(e.target.value)} />
        </form>
      )}
    </Modal>
  );
}

export default PaymentDialog;
