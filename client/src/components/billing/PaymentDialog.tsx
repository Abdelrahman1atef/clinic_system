import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CheckCircle2 } from 'lucide-react';
import * as invoicesApi from '../../api/invoices';
import * as paymentsApi from '../../api/payments';
import { isApiError, isVatChanged } from '../../api/client';
import { vatChangeLines } from './vatChange';
import { einvoiceRefusalFix, type EInvoiceFix } from '../../api/einvoicing';
import { RefusalActions } from '../einvoicing/RefusalActions';
import { useAuth } from '../../context/AuthContext';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { usePermissions } from '../../hooks/usePermissions';
import { useToothLabelMode } from '../../hooks/useToothLabelMode';
import { formatMoney } from '../../utils/money';
import { Alert, Button, Input, Modal, SegmentedControl, Skeleton, useToast } from '../ui';
import { ledgerNotice } from '../../utils/ledger-notice';
import { SuggestedTextarea } from '../text-suggestions/SuggestedTextarea';
import { ReportMenu } from '../reports/ReportMenu';
import { loadOrganizationHeader, patientHeaderOf } from './reportHeaders';
import { buildInvoicePdfBlob } from './invoicePdf';
import { buildPaymentTicketBlob } from './ticketPdf';
import { invoiceLabel, invoicePath, lineDescription, personName, warningKey } from './status';
import { useCurrency } from '../../hooks/useCurrency';
import { PERCENT_STEP } from '../../utils/currencyUnits';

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
 *
 * Reception notes N9/N18 (2026-10-22): a **draft** — a finished visit's invoice nobody has issued yet — is shown for review
 * (its lines, total and warnings) and *Issue and save payment* issues it (§12 rule 17, Invoices Create) and then records the
 * payment: two clicks from the waiting room instead of opening the invoice, issuing it and coming back. A zero total is issued
 * as paid and needs no payment; a payment refused after the issue leaves the issued invoice in the dialog to try again.
 * Callers offer a draft only to users who may both issue invoices and take payments.
 */
export function PaymentDialog({ open, invoiceId, invoice: given, onClose, onSaved }: PaymentDialogProps) {
  const { t, i18n } = useTranslation();
  const units = useCurrency();
  const [toothMode] = useToothLabelMode();
  const { user } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  // #536 (owner 2026-12-23): the payments this dialog has already announced. The dialog can be closed and reopened on the same
  // invoice, and the same Idempotency-Key then makes the server replay the payment it already took — a second notice would say
  // money was taken twice for one payment.
  const announced = useRef(new Set<string>());
  const [loaded, setLoaded] = useState<invoicesApi.Invoice | null>(null);
  const [issued, setIssued] = useState<invoicesApi.Invoice | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<paymentsApi.PaymentMethod>('cash');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  // Audit FIN-13 (D6): one Idempotency-Key per payment request. A re-submit of the very same request (a lost answer) reuses it, so the
  // server replays the first payment; a changed amount or method is another request and gets a new key.
  const attempt = useRef<{ fingerprint: string; key: string } | null>(null);
  const keyFor = (fingerprint: string) => {
    if (attempt.current?.fingerprint !== fingerprint) attempt.current = { fingerprint, key: crypto.randomUUID() };
    return attempt.current.key;
  };
  // 061 (MVP v1.61 §12 rule 17): the issue was refused because the tax terms changed — *Refresh the draft* reads them again.
  const [vatStale, setVatStale] = useState(false);
  // 063 T061: the ways forward of an issue the e-invoicing refused (the citizen's ID, the certificate).
  const [einvoiceFix, setEinvoiceFix] = useState<EInvoiceFix[] | null>(null);
  const [ledgerNote, setLedgerNote] = useState<string | null>(null);
  const [vatLines, setVatLines] = useState<string[]>([]);
  const [saved, setSaved] = useState<paymentsApi.RecordedPayment | null>(null);
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();
  // 037 (MVP v1.33 §12 rule 30, owner decision D2): a discount on the draft before it is issued — Invoices Discount holders only.
  const { can, scopeOf } = usePermissions();
  const [discounted, setDiscounted] = useState<invoicesApi.Invoice | null>(null);
  const [discountType, setDiscountType] = useState<invoicesApi.DiscountType>('fixed');
  const [discount, setDiscount] = useState('');
  const [discountError, setDiscountError] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);

  const invoice = issued ?? discounted ?? given ?? loaded;
  const canDiscount = can('invoices', 'discount');
  const isDraft = invoice?.status === 'draft';
  const draftNothingDue = isDraft && Number(invoice.patient_balance) <= 0;
  // Issued with nothing left to pay (a zero total is issued as paid, rule 17): the dialog only confirms the issue.
  const invoiceReadScope = scopeOf('invoices', 'read');
  const mayPrintInvoice = invoiceReadScope === 'all' ||
    (invoiceReadScope !== null && !!user && invoice?.provider?.id === user.id);
  const issuedOnly = !saved && !!issued && Number(issued.patient_balance) <= 0;

  // Opening starts a fresh payment: reads the invoice when it was not handed over, then pre-fills the balance.
  useEffect(() => {
    if (!open) return;
    reset();
    setIssued(null);
    setSaved(null);
    setDiscounted(null);
    setDiscountType('fixed');
    setDiscount('');
    setDiscountError(null);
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
    setVatStale(false);
    setEinvoiceFix(null);
    try {
      let payAmount = amount;
      // The invoice the payment lands on: the draft becomes the issued invoice, which carries the number the notice names.
      let onInvoice = invoice;
      if (invoice.status === 'draft') {
        const now = await invoicesApi.issue(invoice.id);
        onInvoice = now;
        setIssued(now);
        // #129: taking the payment is not the moment to discover the accounts recorded nothing - say it here, before the dialog closes.
        setLedgerNote(ledgerNotice(now, t));
        if (Number(now.patient_balance) <= 0) return;
        // The amount left as pre-filled follows what the issued invoice says is due.
        if (draftNothingDue || amount === invoice.patient_balance) payAmount = now.patient_balance;
        setAmount(payAmount);
        if (draftNothingDue) return;
      }
      const body = { amount: payAmount, payment_method: method, reference_number: reference.trim() || null, notes: notes.trim() || null };
      const recorded = await paymentsApi.create(invoiceId, body, keyFor(JSON.stringify([invoiceId, body])));
      setSaved(recorded);
      onSaved?.(recorded);
      // #536: a light notice at the top of the screen, so the desk sees the payment recorded while looking at the board. Only a
      // payment that took money reaches this line — an issue-only draft returned above, and a replay of the same payment is silent.
      if (!announced.current.has(recorded.id)) {
        announced.current.add(recorded.id);
        toast.show({
          variant: 'success',
          message: t('payment.toast_recorded', {
            amount: money(recorded.amount),
            number: invoiceLabel(onInvoice, t('invoice.draft')),
            patient: personName(onInvoice.patient, i18n.language),
          }),
          action: { label: t('payment.open_invoice'), onClick: () => { onClose(); navigate(invoicePath(onInvoice.id)); } },
        });
      }
    } catch (err) {
      setVatStale(isVatChanged(err));
      setVatLines(isVatChanged(err) ? vatChangeLines(err.details, t) : []);
      setEinvoiceFix(einvoiceRefusalFix(err));
      setFromError(err);
    } finally {
      setSaving(false);
    }
  };

  /** 061: reads the draft's tax terms again (the refresh the refusal asks for); the amount to take follows the new balance. */
  const refreshDraft = async () => {
    if (!invoice || saving) return;
    setSaving(true);
    try {
      const updated = await invoicesApi.refresh(invoice.id);
      setDiscounted(updated);
      setAmount(updated.patient_balance);
      setVatStale(false);
      reset();
    } catch (err) {
      setFromError(err);
    } finally {
      setSaving(false);
    }
  };

  /** 037: saves the discount on the draft; the amount to take follows the new balance. A refusal (e.g. over the maximum) shows under the field. */
  const applyDiscount = async () => {
    if (!invoice || applying) return;
    const value = Number(discount);
    if (!discount.trim() || Number.isNaN(value) || value < 0) {
      setDiscountError(t('payment.discount_invalid'));
      return;
    }
    setApplying(true);
    setDiscountError(null);
    try {
      const updated = await invoicesApi.update(invoice.id, { discount_type: discountType, discount_amount: value, expected_updated_at: invoice.updated_at });
      setDiscounted(updated);
      setAmount(updated.patient_balance);
    } catch (err) {
      setDiscountError(isApiError(err) ? (err.fieldErrors.discount_amount ?? err.message) : t('errors.unexpected'));
    } finally {
      setApplying(false);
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

  // v1.63.12 (MVP §12 rule 46): the 80 mm collection ticket of the payment just taken.
  const buildTicket = () =>
    buildPaymentTicketBlob({ paymentId: saved?.id ?? '', copy: false, organization: user?.organization, rtl: i18n.language === 'ar', language: i18n.language, t });

  const methods = paymentsApi.PAYMENT_METHODS.map((m) => ({ value: m, label: t(`payment.method.${m}`) }));

  const footer = saved || issuedOnly ? (
    <Button onClick={onClose}>{t('common.close')}</Button>
  ) : (
    <>
      <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
      <Button type="submit" form="payment-form" isLoading={saving} disabled={!invoice}>{isDraft ? t(draftNothingDue ? 'payment.issue_invoice' : 'payment.issue_and_save') : t('payment.save')}</Button>
    </>
  );

  return (
    <Modal open={open} onClose={onClose} title={isDraft ? t('payment.take_title') : t('payment.record_title')} footer={footer}>
      {loadError && <Alert variant="error">{loadError}</Alert>}
      {!invoice && !loadError && <Skeleton className="h-24 w-full" />}
      {invoice && issuedOnly && (
        <div className="flex flex-col gap-ds-4">
          {ledgerNote && <div data-testid="ledger-notice"><Alert variant="warning">{ledgerNote}</Alert></div>}
          <Alert variant="success">
            <span className="flex items-center gap-ds-2">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              {t('payment.issued_nothing_due', { number: invoiceLabel(invoice, t('invoice.draft')) })}
            </span>
          </Alert>
          {mayPrintInvoice && (
            <div className="flex flex-wrap gap-ds-2">
              <ReportMenu
                label={t('invoice.actions.print')}
                kind="invoice"
                patientId={invoice.patient.id}
                subjectId={invoice.id}
                fileName={`${invoice.invoice_number}.pdf`}
                buildPdfBlob={() => buildInvoicePdfBlob(invoice, user?.organization, i18n.language, t, toothMode)}
              />
            </div>
          )}
        </div>
      )}
      {invoice && saved && (
        <div className="flex flex-col gap-ds-4" data-testid="payment-saved">
          {ledgerNote && <div data-testid="ledger-notice"><Alert variant="warning">{ledgerNote}</Alert></div>}
          <Alert variant="success">
            <span className="flex items-center gap-ds-2">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              {t('payment.recorded', { number: saved.payment_number, amount: money(saved.amount) })}
            </span>
          </Alert>
          <p className="text-md text-text">{t('payment.balance_now', { balance: money(saved.invoice.patient_balance) })}</p>
          <div className="flex flex-wrap gap-ds-2">
            <ReportMenu
              label={t('payment.print_receipt')}
              kind="receipt"
              patientId={invoice.patient.id}
              subjectId={saved.id}
              encounterId={invoice.encounter?.id ?? null}
              fileName={`${saved.payment_number}.pdf`}
              buildPdfBlob={buildReceipt}
            />
            <ReportMenu
              label={t('payment.print_ticket')}
              kind="ticket"
              patientId={invoice.patient.id}
              subjectId={saved.id}
              encounterId={invoice.encounter?.id ?? null}
              fileName={`${saved.payment_number}-ticket.pdf`}
              buildPdfBlob={buildTicket}
            />
          </div>
        </div>
      )}
      {invoice && !saved && !issuedOnly && (
        <form id="payment-form" onSubmit={submit} noValidate className="flex flex-col gap-ds-4">
          {ledgerNote && <Alert variant="warning">{ledgerNote}</Alert>}
          {banner && <Alert variant="error">{banner}</Alert>}
          {banner && einvoiceFix && <RefusalActions fix={einvoiceFix} patientId={invoice.patient.id} onLeave={onClose} />}
          {vatStale && vatLines.length > 0 && (
            <ul className="list-disc ps-ds-5 text-sm text-text-secondary" data-testid="vat-change-lines">
              {vatLines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          )}
          {vatStale && (
            <Button type="button" variant="secondary" size="sm" isLoading={saving} onClick={() => void refreshDraft()}>
              {t('invoice.vat_changed_refresh')}
            </Button>
          )}
          <p className="text-sm text-text-secondary">
            {t('payment.for_invoice', { number: invoiceLabel(invoice, t('invoice.draft')), patient: personName(invoice.patient, i18n.language) })}
            {invoice.provider && ` · ${t('payment.provider', { name: personName(invoice.provider, i18n.language) })}`}
            {' · '}
            {t('payment.balance_due', { balance: money(invoice.patient_balance) })}
          </p>
          {isDraft && (
            <section aria-label={t('payment.review')} className="space-y-ds-2 rounded-md border border-border bg-surface-subtle p-ds-3" data-testid="payment-review">
              {invoice.warnings.map((w) => (
                <Alert key={w} variant="warning">{t(warningKey(w))}</Alert>
              ))}
              <ul className="space-y-ds-1 text-md text-text">
                {invoice.items.map((item) => (
                  <li key={item.id} className="flex items-baseline justify-between gap-ds-3">
                    <span className="min-w-0 truncate">
                      {lineDescription(item, invoice.encounter?.visit_category, t)}
                      {item.quantity > 1 && <span className="text-text-secondary">{` × ${item.quantity}`}</span>}
                    </span>
                    <span className="shrink-0 tabular-nums">{money(item.total)}</span>
                  </li>
                ))}
              </ul>
              <p className="flex items-baseline justify-between gap-ds-3 border-t border-border pt-ds-2 text-md font-semibold text-text">
                <span>{t('invoice.total')}</span>
                <span className="tabular-nums">{money(invoice.total)}</span>
              </p>
              {canDiscount && (
                <div className="flex flex-wrap items-end gap-ds-2 border-t border-border pt-ds-2">
                  <SegmentedControl
                    name="payment-discount-type"
                    aria-label={t('invoice.invoice_discount')}
                    value={discountType}
                    onChange={(v) => v && setDiscountType(v)}
                    options={[
                      { value: 'fixed', label: t('invoice.discount_fixed') },
                      { value: 'percentage', label: t('invoice.discount_percentage') },
                    ]}
                  />
                  <div className="min-w-[8rem] flex-1">
                    <Input
                      name="discount"
                      label={t('invoice.discount_amount')}
                      type="number"
                      min="0"
                      step={discountType === 'percentage' ? PERCENT_STEP : units.step}
                      inputMode="decimal"
                      dir="ltr"
                      value={discount}
                      error={discountError ?? undefined}
                      onChange={(e) => {
                        setDiscount(e.target.value);
                        setDiscountError(null);
                      }}
                    />
                  </div>
                  <Button variant="secondary" size="sm" isLoading={applying} onClick={() => void applyDiscount()}>
                    {t('payment.apply_discount')}
                  </Button>
                </div>
              )}
              <p className="text-sm text-text-secondary">{t('payment.issue_hint')}</p>
            </section>
          )}
          {!draftNothingDue && (
            <>
              <Input
                name="amount"
                label={t('invoice.amount')}
                type="number"
                min="0"
                step={units.step}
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
              <SuggestedTextarea suggestions="billing_notes" name="notes" label={t('invoice.notes')} maxLength={2000} value={notes} error={fieldErrors.notes} onValueChange={setNotes} />
            </>
          )}
        </form>
      )}
    </Modal>
  );
}

export default PaymentDialog;
