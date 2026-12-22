import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Ban, Banknote, BellRing, CheckCircle2, Pencil, Plus, Receipt, RefreshCw, Trash2 } from 'lucide-react';
import * as invoicesApi from '../api/invoices';
import { isApiError, isSetupRefusal, isVatChanged } from '../api/client';
import { vatChangeLines } from '../components/billing/vatChange';
import { useAuth } from '../context/AuthContext';
import { usePermissions } from '../hooks/usePermissions';
import { useFieldErrors } from '../hooks/useFieldErrors';
import { formatMoney } from '../utils/money';
import { ledgerNotice } from '../utils/ledger-notice';
import { InvoiceLineDialog } from '../components/billing/InvoiceLineDialog';
import { PaymentDialog } from '../components/billing/PaymentDialog';
import EInvoiceBanner from '../components/einvoicing/EInvoiceBanner';
import EInvoiceChip from '../components/einvoicing/EInvoiceChip';
import * as einvoicingApi from '../api/einvoicing';
import { RefundDialog } from '../components/billing/RefundDialog';
import { SettlementDialog } from '../components/billing/SettlementDialog';
import { CreditNoteDialog } from '../components/billing/CreditNoteDialog';
import * as paymentsApi from '../api/payments';
import { loadOrganizationHeader, patientHeaderOf } from '../components/billing/reportHeaders';
import { buildInvoicePdfBlob } from '../components/billing/invoicePdf';
import { buildPaymentTicketBlob } from '../components/billing/ticketPdf';
import { ReportMenu } from '../components/reports/ReportMenu';
import { SendMessageDialog } from '../components/messages/SendMessageDialog';
import { INVOICE_STATUS_VARIANT, invoicePath, cancellationReasonText, invoiceLabel, lineDescription, mayPrintTicket, personName, warningKey } from '../components/billing/status';
import {
  Alert, Badge, Button, DetailCard, DetailRow, Input, Modal, PageHeader, SegmentedControl, Skeleton, Table, TableActions, TableBody, TableCard, TableCell, TableEmpty, TableHead,
  TableHeaderCell, TableRow, useToast,
} from '../components/ui';
import { SuggestedTextarea } from '../components/text-suggestions/SuggestedTextarea';
import { useToothLabelMode } from '../hooks/useToothLabelMode';
import { toothLabelOf } from '../components/dental/teeth';
import { useCurrency } from '../hooks/useCurrency';
import { PERCENT_STEP, toMinor } from '../utils/currencyUnits';
import { formatDay } from '../utils/date';

/**
 * 022 US2 + US4 (contracts/ui.md *Invoice*): one invoice — its status, the coverage snapshot, the lines with the patient
 * and insurer shares, the totals per share, and the actions the user may take. A draft is edited here (lines, discount,
 * due date), refreshed, issued (no confirmation: the draft review is the check) or cancelled with a reason. Editing and
 * issuing a draft need Invoices Create (owner decision 2026-10-07: the front desk issues and collects, SC-001); cancel and
 * credit notes need Invoices Update.
 */
export default function Invoice() {
  const { id = '' } = useParams();
  const { t, i18n } = useTranslation();
  const units = useCurrency();
  // Audit 2026-10-25 CLN-02: a line's tooth in the reader's notation.
  const [labelMode] = useToothLabelMode();
  const navigate = useNavigate();
  const toast = useToast();
  const { can, scopeOf } = usePermissions();
  // 037 (MVP v1.33 §12 rule 30): only Invoices Discount holders set a discount (the invoice's or a line's).
  const canDiscount = can('invoices', 'discount');
  const { user } = useAuth();
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [refunding, setRefunding] = useState<{ id: string; payment_number: string; refundable: string } | null>(null);
  const [creditOpen, setCreditOpen] = useState(false);
  const [settlement, setSettlement] = useState<{ mode: 'discount' | 'credit'; initial?: { amount: string; reason: string } } | null>(null);
  const [remindOpen, setRemindOpen] = useState(false);
  const [invoice, setInvoice] = useState<invoicesApi.Invoice | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [lineDialog, setLineDialog] = useState<{ open: boolean; item: invoicesApi.InvoiceItem | null }>({ open: false, item: null });
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [details, setDetails] = useState({ due_date: '', notes: '', discount_type: '' as '' | invoicesApi.DiscountType, discount_amount: units.zero });
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();

  const load = useCallback(async () => {
    try {
      setInvoice(await invoicesApi.get(id));
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setLoading(false);
    }
  }, [id, t]);

  useEffect(() => {
    setLoading(true);
    void load();
  }, [load]);

  // 061 (MVP v1.61 §12 rule 17): the message of an issue refused because the tax terms changed — shown with a *Refresh* button.
  const [vatChanged, setVatChanged] = useState<{ message: string; lines: string[] } | null>(null);

  const run = async <T,>(key: string, action: () => Promise<T>, success: string | ((result: T) => { message: string; variant?: 'success' | 'warning' })) => {
    setBusy(key);
    setVatChanged(null);
    try {
      const result = await action();
      const shown = typeof success === 'string' ? { message: success } : success(result);
      // #129: a warning under a green tick is the noise problem - the desk learns to dismiss green, and then dismisses the one that matters.
      toast.show({ variant: shown.variant ?? 'success', message: shown.message });
      await load();
    } catch (err) {
      if (isVatChanged(err)) setVatChanged({ message: err.message, lines: vatChangeLines(err.details, t) });
      // 049 (MVP v1.47 §5 SR4): an issue refused for setup has its own toast (with *Fix it*).
      else if (!isSetupRefusal(err)) {
        // 063 T061 (FR-032): an issue the e-invoicing refused names its way forward as the toast's button.
        const fix = einvoicingApi.einvoiceRefusalFix(err);
        const action =
          fix?.includes('patient_national_id') && invoice
            ? { label: t('einvoicing.blockers.fix_patient'), onClick: () => navigate(`/patients/${invoice.patient.id}/edit`) }
            : fix?.includes('renew_certificate')
              ? { label: t('einvoicing.blockers.open_einvoicing'), onClick: () => navigate('/admin/einvoicing') }
              : undefined;
        toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected'), action });
      }
    } finally {
      setBusy(null);
    }
  };

  if (loading) return <Skeleton className="h-40 w-full" />;
  if (!invoice) {
    return (
      <div>
        <Alert variant="error">{error ?? t('errors.unexpected')}</Alert>
        <Button className="mt-ds-4" variant="secondary" onClick={() => navigate('/billing/invoices')}>
          <ArrowLeft className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
          {t('invoice.back')}
        </Button>
      </div>
    );
  }

  const money = (value: string) => formatMoney(value, invoice.currency, i18n.language);
  const isDraft = invoice.status === 'draft';
  const isZeroFollowUp = invoice.encounter?.visit_category === 'follow_up' && toMinor(invoice.total, units.digits) === 0 &&
    invoice.items.some((item) => item.line_kind === 'consultation' && toMinor(item.unit_price, units.digits) === 0);
  const mayUpdate = can('invoices', 'update');
  // Preparing and issuing a draft (lines, discount, refresh, Issue) is Invoices Create — the user who reviewed it issues it.
  const canEdit = isDraft && can('invoices', 'create');
  // 022 US3: a payment on an issued invoice that still has a patient balance (the server enforces it again).
  const canPay = can('payments', 'create') && ['issued', 'partially_paid', 'overdue'].includes(invoice.status) && Number(invoice.patient_balance) > 0;
  // 023 US1 (contracts/ui.md *Entry points*): an issued invoice the patient still owes on — *Send payment reminder* → *Send*.
  const canRemind = can('messages', 'send') && ['issued', 'partially_paid', 'overdue'].includes(invoice.status) && Number(invoice.patient_balance) > 0;
  const canPrint = invoice.status !== 'draft';
  // 022 US7: credit notes on an issued, not closed invoice (Invoices Update); refunds per payment row (Payments Refund).
  const canCredit = mayUpdate && ['issued', 'partially_paid', 'overdue', 'paid'].includes(invoice.status);
  const canRefund = can('payments', 'refund');
  const paidForDiscount = toMinor(invoice.patient_total, units.digits) - toMinor(invoice.credit_patient, units.digits) -
    toMinor(invoice.patient_balance, units.digits);
  const canSettleDiscount = canDiscount && paidForDiscount > 0 && ['paid', 'partially_paid', 'overdue'].includes(invoice.status);
  const canUseCredit = canCredit && Number(invoice.patient_balance) < 0;
  const rtl = i18n.language === 'ar';
  const buildInvoicePdf = () => buildInvoicePdfBlob(invoice, user?.organization, i18n.language, t, labelMode);
  const buildReceiptPdf = (payment: invoicesApi.InvoicePayment) => async () => {
    const [{ buildReceiptReportBlob }, organization] = await Promise.all([
      import('../reports/ReceiptReport'),
      loadOrganizationHeader(user?.organization, t('reports.tax_number')),
    ]);
    return buildReceiptReportBlob({
      payment,
      // FR-011: the balance right after THIS payment (the server's figure, the ticket's own), not the invoice's live one
      invoice: { invoice_number: invoice.invoice_number, patient_balance: payment.balance_after, currency: invoice.currency },
      patient: patientHeaderOf(invoice.patient),
      organization,
      rtl,
      language: i18n.language,
      t,
    });
  };
  // v1.63.12 (MVP §12 rule 46): the 80 mm collection ticket of a payment or refund, a reprint marked as a copy.
  const buildTicketPdf = (payment: invoicesApi.InvoicePayment) => () =>
    buildPaymentTicketBlob({ paymentId: payment.id, copy: true, organization: user?.organization, rtl, language: i18n.language, t });
  const buildCreditNotePdf = (note: invoicesApi.InvoiceCreditNote) => async () => {
    const [{ buildCreditNoteReportBlob }, organization] = await Promise.all([
      import('../reports/CreditNoteReport'),
      loadOrganizationHeader(user?.organization, t('reports.tax_number')),
    ]);
    const document = invoice.einvoice?.documents.find((d) => d.credit_note_id === note.id);
    const phase1 = note.einvoice_phase1 ?? null;
    const { qrPathOf } = await import('../reports/qr');
    const einvoice = document
      ? { qr: await qrPathOf(document.qr), test: document.test, seller: document.seller, issuedAt: document.issued_at, print: document.print }
      : phase1
        ? { qr: await qrPathOf(phase1.qr), test: false, seller: phase1.seller, issuedAt: note.created_at, print: null }
        : null;
    return buildCreditNoteReportBlob({
      einvoice,
      note,
      invoice: { invoice_number: invoice.invoice_number, currency: invoice.currency, vat_rate: invoice.vat_rate },
      patient: patientHeaderOf(invoice.patient),
      organization,
      rtl,
      language: i18n.language,
      t,
    });
  };
  // Audit FIN-14 (owner decision D2): only a draft is cancelled; an issued invoice is corrected with a credit note.
  const canCancel = mayUpdate && invoice.status === 'draft';
  const patientName = personName(invoice.patient, i18n.language);
  const hasInsurer = invoice.file_type === 'insurance' && !invoice.coverage_expired;
  // Kind, description, tooth, qty, unit, discount, net, patient share, VAT — plus the insurer share and the actions when shown.
  const lineColumns = 9 + (hasInsurer ? 1 : 0) + (canEdit ? 1 : 0);
  const describe = (item: invoicesApi.InvoiceItem) => lineDescription(item, invoice.encounter?.visit_category, t);

  const openDetails = () => {
    reset();
    setDetails({
      due_date: invoice.due_date ?? '',
      notes: invoice.notes ?? '',
      discount_type: invoice.discount_type ?? '',
      discount_amount: invoice.discount_amount,
    });
    setDetailsOpen(true);
  };

  const saveDetails = async (e: FormEvent) => {
    e.preventDefault();
    setBusy('details');
    reset();
    try {
      await invoicesApi.update(invoice.id, {
        due_date: details.due_date || null,
        notes: details.notes.trim() || null,
        discount_type: details.discount_type || null,
        discount_amount: details.discount_type ? details.discount_amount || 0 : 0,
      });
      toast.show({ variant: 'success', message: t('invoice.saved') });
      setDetailsOpen(false);
      await load();
    } catch (err) {
      setFromError(err);
    } finally {
      setBusy(null);
    }
  };

  const submitCancel = async (e: FormEvent) => {
    e.preventDefault();
    setBusy('cancel');
    reset();
    try {
      await invoicesApi.cancel(invoice.id, reason.trim());
      toast.show({ variant: 'success', message: t('invoice.cancelled') });
      setCancelOpen(false);
      setReason('');
      await load();
    } catch (err) {
      setFromError(err);
    } finally {
      setBusy(null);
    }
  };

  const coverageText = () => {
    if (invoice.coverage_expired) return t('invoice.coverage.expired');
    if (invoice.file_type === 'discount') return t('invoice.coverage.discount', { pct: invoice.discount_pct ?? 0 });
    if (invoice.file_type === 'insurance') {
      const company = invoice.insurance_company ? personName(invoice.insurance_company, i18n.language) : '';
      return t('invoice.coverage.insurance', { company, pct: invoice.copay_pct ?? 100 });
    }
    return t('invoice.coverage.cash');
  };

  return (
    <div>
      <PageHeader
        title={t('invoice.heading', { number: invoiceLabel(invoice, t('invoice.draft')) })}
        icon={<Receipt />}
        subtitle={patientName}
        actions={
          <div className="flex flex-wrap items-center gap-ds-2">
            <Badge variant={INVOICE_STATUS_VARIANT[invoice.status]} size="lg">{t(`invoice.status.${invoice.status}`)}</Badge>
            {isZeroFollowUp && <Badge variant="neutral">{t('invoice.zero_follow_up')}</Badge>}
            <EInvoiceChip einvoice={invoice.einvoice} />
            {canEdit && (
              <Button size="sm" isLoading={busy === 'issue'} onClick={() => void run('issue', () => invoicesApi.issue(invoice.id), (issued) => {
                const notice = ledgerNotice(issued, t);
                return notice ? { message: notice, variant: 'warning' as const } : { message: t('invoice.issued') };
              })}>
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                {t('invoice.actions.issue')}
              </Button>
            )}
            {canEdit && (
              <Button size="sm" variant="secondary" isLoading={busy === 'refresh'} onClick={() => void run('refresh', () => invoicesApi.refresh(invoice.id), t('invoice.refreshed'))}>
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                {t('invoice.actions.refresh')}
              </Button>
            )}
            {canEdit && (
              <Button size="sm" variant="secondary" onClick={openDetails}>
                <Pencil className="h-4 w-4" aria-hidden="true" />
                {t('invoice.actions.edit_details')}
              </Button>
            )}
            {canCancel && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  reset();
                  setCancelOpen(true);
                }}
              >
                <Ban className="h-4 w-4" aria-hidden="true" />
                {t('invoice.actions.cancel')}
              </Button>
            )}
            {canPay && (
              <Button size="sm" onClick={() => setPaymentOpen(true)}>
                <Banknote className="h-4 w-4" aria-hidden="true" />
                {t('payment.record')}
              </Button>
            )}
            {canRemind && (
              <Button size="sm" variant="secondary" onClick={() => setRemindOpen(true)}>
                <BellRing className="h-4 w-4" aria-hidden="true" />
                {t('messages.send_payment_reminder')}
              </Button>
            )}
            {canCredit && (
              <Button size="sm" variant="secondary" onClick={() => setCreditOpen(true)}>
                {t('creditNote.action')}
              </Button>
            )}
            {canSettleDiscount && (
              <Button size="sm" variant="secondary" onClick={() => setSettlement({ mode: 'discount' })}>
                {t('settlement.discount')}
              </Button>
            )}
            {canUseCredit && (
              <Button size="sm" variant="secondary" onClick={() => setSettlement({ mode: 'credit' })}>
                {t('settlement.use_credit')}
              </Button>
            )}
            {canPrint && (
              <ReportMenu
                label={t('invoice.actions.print')}
                kind="invoice"
                patientId={invoice.patient.id}
                subjectId={invoice.id}
                encounterId={invoice.encounter?.id ?? null}
                fileName={`${invoice.invoice_number ?? 'invoice'}.pdf`}
                buildPdfBlob={buildInvoicePdf}
              />
            )}
            <Button size="sm" variant="secondary" onClick={() => navigate('/billing/invoices')}>
              <ArrowLeft className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
              {t('invoice.back')}
            </Button>
          </div>
        }
      />

      <EInvoiceBanner
        einvoice={invoice.einvoice}
        canReissue={mayUpdate && can('invoices', 'create')}
        busy={busy === 'reissue'}
        onReissue={(reason) =>
          void (async () => {
            setBusy('reissue');
            try {
              const result = await einvoicingApi.creditAndReissue(invoice.id, reason);
              toast.show({ variant: 'success', message: t('einvoicing.banner.reissued') });
              if (result.draft) navigate(`/billing/invoices/${result.draft.id}`);
              else await load();
            } catch (err) {
              toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
            } finally {
              setBusy(null);
            }
          })()
        }
      />
      {invoice.consultation_invoice && (
        <Alert variant={Number(invoice.consultation_invoice.patient_balance) > 0 ? 'warning' : 'info'} className="mb-ds-4">
          <p>{t('billing.separate_consultation')}</p>
          <Link className="font-semibold text-primary hover:underline" to={invoicePath(invoice.consultation_invoice.id)}>
            {invoice.consultation_invoice.invoice_number ?? t('encounter.consultation.open_draft')}
          </Link>
          <p>{t('billing.consultation_invoice_amounts', {
            status: t(`invoice.status.${invoice.consultation_invoice.status}`),
            total: money(invoice.consultation_invoice.total), balance: money(invoice.consultation_invoice.patient_balance),
          })}</p>
          {invoice.consultation_invoice.patient_paid !== null && <p>{t('billing.consultation_invoice_paid', { amount: money(invoice.consultation_invoice.patient_paid) })}</p>}
        </Alert>
      )}
      {vatChanged && (
        <Alert variant="warning" className="mb-ds-4">
          <p>{vatChanged.message}</p>
          {vatChanged.lines.length > 0 && (
            <ul className="mt-ds-2 list-disc ps-ds-5" data-testid="vat-change-lines">
              {vatChanged.lines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          )}
          <Button className="mt-ds-2" size="sm" isLoading={busy === 'refresh'} onClick={() => void run('refresh', () => invoicesApi.refresh(invoice.id), t('invoice.refreshed'))}>
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            {t('invoice.vat_changed_refresh')}
          </Button>
        </Alert>
      )}
      {invoice.warnings.map((w) => (
        <Alert key={w} variant="warning" className="mb-ds-4">{t(warningKey(w))}</Alert>
      ))}
      {invoice.status === 'cancelled' && (
        <Alert variant="info" className="mb-ds-4">{t('invoice.cancelled_note', { reason: cancellationReasonText(invoice.cancellation_reason, t) })}</Alert>
      )}
      <div data-testid="coverage-banner" className="mb-ds-4">
        <Alert variant="info">
          {/* 052 (MVP v1.50 §12 rule 16): a bill sent (or switched) as cash says the insurance on file was not used. */}
          {invoice.bill_as === 'cash' ? t('invoice.coverage.billed_as_cash') : coverageText()}
          {invoice.vat_exempt_reason === 'citizen' && <span className="block">{t('invoice.coverage.citizen_exempt')}</span>}
        </Alert>
        {/* 052 (§12 rule 16, §21 Billing 31): the desk switches a draft between the patient's coverage and cash (Invoices Create). */}
        {canEdit && !invoice.items.some((i) => i.line_kind === 'plan_agreement') && (
          <div className="mt-ds-3" data-testid="bill-as">
            <SegmentedControl
              name="bill-as"
              label={t('invoice.bill_as.label')}
              hint={t('invoice.bill_as.hint')}
              size="sm"
              value={invoice.bill_as ?? 'coverage'}
              disabled={busy === 'route'}
              onChange={(v) => {
                if ((v === 'coverage' || v === 'cash') && v !== (invoice.bill_as ?? 'coverage')) {
                  void run('route', () => invoicesApi.update(invoice.id, { bill_as: v }), t('invoice.bill_as.saved'));
                }
              }}
              options={[
                { value: 'coverage', label: t('invoice.bill_as.coverage') },
                { value: 'cash', label: t('invoice.bill_as.cash') },
              ]}
            />
          </div>
        )}
      </div>

      <div className="mb-ds-5 grid grid-cols-1 gap-ds-5 md:grid-cols-2">
        <DetailCard title={t('invoice.details')}>
          <DetailRow label={t('invoice.patient')} value={can('patients', 'read') ? <Link className="text-primary underline-offset-2 hover:underline" to={`/patients/${invoice.patient.id}`}>{patientName}</Link> : patientName} />
          <DetailRow label={t('invoice.date')} value={<span dir="ltr">{invoice.invoice_date}</span>} />
          <DetailRow label={t('invoice.due_date')} value={invoice.due_date ? <span dir="ltr">{invoice.due_date}</span> : '—'} />
          <DetailRow label={t('invoice.provider')} value={invoice.provider ? personName(invoice.provider, i18n.language) : '—'} />
          {invoice.encounter && (
            <DetailRow
              label={t('invoice.visit')}
              value={
                can('encounters', 'read') ? (
                  <Link className="text-primary underline-offset-2 hover:underline" to={`/encounters/${invoice.encounter.id}`}>
                    <span dir="ltr">{invoice.encounter.encounter_number}</span>
                  </Link>
                ) : (
                  <span dir="ltr">{invoice.encounter.encounter_number}</span>
                )
              }
            />
          )}
          {/* 037 (MVP v1.33 §12 rule 28): the consultation paid at reception — the invoice names its appointment. */}
          {invoice.appointment && (
            <DetailRow label={t('invoice.checkin')} value={t('invoice.checkin_of', { time: invoice.appointment.start_time })} />
          )}
          {invoice.treatment_plan_id && (
            <DetailRow
              label={t('invoice.plan')}
              value={
                can('treatment_plans', 'read') ? (
                  <Link className="text-primary underline-offset-2 hover:underline" to={`/treatment-plans/${invoice.treatment_plan_id}`}>
                    {t('invoice.open_plan')}
                  </Link>
                ) : (
                  t('invoice.from_plan')
                )
              }
            />
          )}
          {invoice.notes && <DetailRow label={t('invoice.notes')} value={invoice.notes} full />}
        </DetailCard>

        <DetailCard title={t('invoice.totals')}>
          <DetailRow label={t('invoice.subtotal')} value={money(invoice.subtotal)} />
          {Number(invoice.discount_amount) > 0 && (
            <DetailRow
              label={t('invoice.invoice_discount')}
              value={invoice.discount_type === 'percentage' ? `${Number(invoice.discount_amount).toFixed(2)} %` : money(invoice.discount_amount)}
            />
          )}
          <DetailRow label={t('invoice.tax', { rate: invoice.vat_rate })} value={money(invoice.tax_amount)} />
          <DetailRow label={t('invoice.total')} value={<strong>{money(invoice.total)}</strong>} />
          <DetailRow label={t('invoice.patient_total')} value={money(invoice.patient_total)} />
          <DetailRow label={t('invoice.patient_balance')} value={<strong>{money(invoice.patient_balance)}</strong>} />
          {hasInsurer && <DetailRow label={t('invoice.insurer_total')} value={money(invoice.insurer_total)} />}
          {hasInsurer && <DetailRow label={t('invoice.insurer_balance')} value={<strong>{money(invoice.insurer_balance)}</strong>} />}
        </DetailCard>
      </div>

      <div className="mb-ds-2 flex items-center justify-between gap-ds-3">
        <h2 className="text-lg font-semibold text-text">{t('invoice.lines')}</h2>
        {canEdit && (
          <Button size="sm" onClick={() => setLineDialog({ open: true, item: null })}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            {t('invoice.add_line')}
          </Button>
        )}
      </div>
      <TableCard className="mb-ds-6">
        <Table>
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('invoice.kind')}</TableHeaderCell>
              <TableHeaderCell>{t('invoice.description')}</TableHeaderCell>
              <TableHeaderCell>{t('invoice.tooth')}</TableHeaderCell>
              <TableHeaderCell>{t('invoice.quantity')}</TableHeaderCell>
              <TableHeaderCell>{t('invoice.unit_price')}</TableHeaderCell>
              <TableHeaderCell>{t('invoice.discount')}</TableHeaderCell>
              <TableHeaderCell>{t('invoice.net')}</TableHeaderCell>
              <TableHeaderCell>{t('invoice.patient_share')}</TableHeaderCell>
              {hasInsurer && <TableHeaderCell>{t('invoice.insurer_share')}</TableHeaderCell>}
              <TableHeaderCell>{t('invoice.vat')}</TableHeaderCell>
              {canEdit && <TableHeaderCell>{t('common.actions')}</TableHeaderCell>}
            </TableRow>
          </TableHead>
          <TableBody>
            {invoice.items.length === 0 ? (
              <TableEmpty message={t('invoice.no_lines')} colSpan={lineColumns} />
            ) : (
              invoice.items.map((item) => (
                <TableRow openOnClick key={item.id}>
                  <TableCell>{t(`invoice.line_kind.${item.line_kind}`)}</TableCell>
                  <TableCell>{describe(item)}</TableCell>
                  <TableCell>{item.tooth_number != null ? toothLabelOf(item.tooth_number, labelMode) : '—'}</TableCell>
                  <TableCell>{item.quantity}</TableCell>
                  <TableCell>{money(item.unit_price)}</TableCell>
                  <TableCell>{money(item.discount)}</TableCell>
                  <TableCell>{money(item.total)}</TableCell>
                  <TableCell>{money(item.patient_share)}</TableCell>
                  {hasInsurer && <TableCell>{money(item.insurer_share)}</TableCell>}
                  <TableCell>{item.vat_exempt ? t('invoice.exempt') : money(String(Number(item.patient_tax) + Number(item.insurer_tax)))}</TableCell>
                  {canEdit && (
                    <TableCell>
                      <TableActions>
                        {/* 057 (owner walk D1): the plan's agreed-price line is fixed by the agreement - remove the draft to bill again. */}
                        {item.line_kind !== 'plan_agreement' && <Button data-row-details size="sm" variant="ghost" onClick={() => setLineDialog({ open: true, item })}>{t('common.edit')}</Button>}
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={t('invoice.remove_line', { name: describe(item) })}
                          isLoading={busy === `delete-${item.id}`}
                          onClick={() => void run(`delete-${item.id}`, () => invoicesApi.deleteItem(item.id), t('invoice.line_removed'))}
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </Button>
                      </TableActions>
                    </TableCell>
                  )}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </TableCard>

      {invoice.payments.length > 0 && (
        <section className="mb-ds-6" aria-labelledby="invoice-payments">
          <h2 id="invoice-payments" className="mb-ds-2 text-lg font-semibold text-text">{t('invoice.payments')}</h2>
          <TableCard>
            <Table>
              <TableHead>
                <TableRow>
                  <TableHeaderCell>{t('invoice.number')}</TableHeaderCell>
                  <TableHeaderCell>{t('invoice.date')}</TableHeaderCell>
                  <TableHeaderCell>{t('invoice.method')}</TableHeaderCell>
                  <TableHeaderCell>{t('invoice.amount')}</TableHeaderCell>
                  {/* 052 (MVP v1.50 §12 rule 35): who recorded each payment or refund. */}
                  <TableHeaderCell>{t('payment.received_by')}</TableHeaderCell>
                  <TableHeaderCell>{t('common.actions')}</TableHeaderCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {invoice.payments.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell><span dir="ltr">{p.payment_number}</span></TableCell>
                    <TableCell><span dir="ltr">{p.payment_date}</span></TableCell>
                    <TableCell>{t(`payment.method.${p.payment_method}`)}</TableCell>
                    <TableCell>
                      {p.kind === 'refund' ? `− ${money(p.amount)}` : money(p.amount)}
                      {p.refund_kind === 'payment_error' && <span className="block text-sm text-text-secondary">{t('refund.payment_error_recorded')}</span>}
                    </TableCell>
                    <TableCell data-testid="received-by">
                      {p.received_by_user ? personName(p.received_by_user, i18n.language) : '—'}
                      {p.received_by_user?.employee_number && <> · <bdi>{p.received_by_user.employee_number}</bdi></>}
                    </TableCell>
                    <TableCell>
                      {p.kind === 'payment' && canRefund && Number(paymentsApi.refundableOf(p, units.digits)) > 0 && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setRefunding({ id: p.id, payment_number: p.payment_number, refundable: paymentsApi.refundableOf(p, units.digits) })}
                        >
                          {t('refund.action')}
                        </Button>
                      )}
                      {p.kind === 'payment' && can('payments', 'read') && (
                        <ReportMenu
                          label={t('payment.receipt')}
                          kind="receipt"
                          patientId={invoice.patient.id}
                          subjectId={p.id}
                          encounterId={invoice.encounter?.id ?? null}
                          fileName={`${p.payment_number}.pdf`}
                          buildPdfBlob={buildReceiptPdf(p)}
                        />
                      )}
                      {can('payments', 'read') && mayPrintTicket({ received_by: p.received_by_user?.id ?? null }, { id: user?.id, scope: scopeOf('payments', 'read') }) && (
                        <ReportMenu
                          label={t('payment.print_ticket')}
                          kind="ticket"
                          patientId={invoice.patient.id}
                          subjectId={p.id}
                          encounterId={invoice.encounter?.id ?? null}
                          fileName={`${p.payment_number}-ticket.pdf`}
                          buildPdfBlob={buildTicketPdf(p)}
                        />
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableCard>
        </section>
      )}

      {invoice.credit_notes.length > 0 && (
        <section className="mb-ds-6" aria-labelledby="invoice-credit-notes">
          <h2 id="invoice-credit-notes" className="mb-ds-2 text-lg font-semibold text-text">{t('invoice.credit_notes')}</h2>
          <TableCard>
            <Table>
              <TableHead>
                <TableRow>
                  <TableHeaderCell>{t('invoice.number')}</TableHeaderCell>
                  <TableHeaderCell>{t('invoice.reason')}</TableHeaderCell>
                  <TableHeaderCell>{t('invoice.amount')}</TableHeaderCell>
                  <TableHeaderCell>{t('common.actions')}</TableHeaderCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {invoice.credit_notes.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell><span dir="ltr">{c.credit_number}</span></TableCell>
                    <TableCell>{c.reason}</TableCell>
                    <TableCell>{money(String(Number(c.patient_amount) + Number(c.insurer_amount)))}</TableCell>
                    <TableCell>
                      <ReportMenu
                        label={t('creditNote.print')}
                        kind="credit_note"
                        patientId={invoice.patient.id}
                        subjectId={c.id}
                        encounterId={invoice.encounter?.id ?? null}
                        fileName={`${c.credit_number}.pdf`}
                        buildPdfBlob={buildCreditNotePdf(c)}
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableCard>
        </section>
      )}

      {Boolean(invoice.credit_applications?.length) && (
        <DetailCard title={t('settlement.applications')}>
          {invoice.credit_applications?.map((movement) => {
            const outgoing = movement.source.id === invoice.id;
            const other = outgoing ? movement.target : movement.source;
            return (
              <DetailRow key={movement.id} label={
                t(outgoing ? 'settlement.application_to' : 'settlement.application_from', { invoice: other.invoice_number ?? '—' })
              } value={other.invoice_number ? (
                <Link className="text-primary underline" to={`/billing/invoices/${other.id}`}>
                  {`${money(movement.amount)} · ${formatDay(movement.date, i18n.language)}`}
                </Link>
              ) : `${money(movement.amount)} · ${formatDay(movement.date, i18n.language)}`} />
            );
          })}
        </DetailCard>
      )}

      <RefundDialog
        open={!!refunding}
        payment={refunding}
        currency={invoice.currency}
        onSettlement={canSettleDiscount ? (initial) => {
          setRefunding(null);
          setSettlement({ mode: 'discount', initial });
        } : undefined}
        onClose={() => setRefunding(null)}
        onSaved={(result) => {
          setRefunding(null);
          toast.show({ variant: 'success', message: t('approval_request' in result ? 'refund.request_submitted' : 'refund.recorded') });
          void load();
        }}
      />
      {settlement && (
        <SettlementDialog invoice={invoice} mode={settlement.mode} initial={settlement.initial}
          canRefund={canRefund} canApply={mayUpdate && can('payments', 'create')}
          onClose={() => setSettlement(null)}
          onSaved={(pending) => {
            setSettlement(null);
            const message = pending === 'discount' ? 'settlement.pending'
              : pending === 'patient_credit' ? 'settlement.patient_credit_pending' : 'settlement.saved';
            toast.show({ variant: 'success', message: t(message) });
            void load();
          }} />
      )}
      <CreditNoteDialog
        open={creditOpen}
        invoice={invoice}
        onClose={() => setCreditOpen(false)}
        onSaved={(note) => {
          setCreditOpen(false);
          toast.show({ variant: 'success', message: 'credit_number' in note
            ? t('creditNote.created', { number: note.credit_number })
            : t('creditNote.requested') });
          void load();
        }}
      />

      {canPay && <PaymentDialog open={paymentOpen} invoiceId={invoice.id} invoice={invoice} onClose={() => { setPaymentOpen(false); void load(); }} />}

      <InvoiceLineDialog
        open={lineDialog.open}
        invoiceId={invoice.id}
        item={lineDialog.item}
        onClose={() => setLineDialog({ open: false, item: null })}
        onSaved={() => {
          setLineDialog({ open: false, item: null });
          void load();
        }}
      />

      <Modal
        open={detailsOpen}
        onClose={() => setDetailsOpen(false)}
        title={t('invoice.actions.edit_details')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDetailsOpen(false)}>{t('common.cancel')}</Button>
            <Button type="submit" form="invoice-details-form" isLoading={busy === 'details'}>{t('common.save')}</Button>
          </>
        }
      >
        <form id="invoice-details-form" onSubmit={saveDetails} noValidate className="flex flex-col gap-ds-4">
          {banner && <Alert variant="error">{banner}</Alert>}
          <Input
            name="due_date"
            label={t('invoice.due_date')}
            type="date"
            dir="ltr"
            value={details.due_date}
            error={fieldErrors.due_date}
            onChange={(e) => {
              setDetails((prev) => ({ ...prev, due_date: e.target.value }));
              clearField('due_date');
            }}
          />
          {canDiscount && (
          <div>
            <span className="mb-ds-1 block text-sm font-medium text-text">{t('invoice.invoice_discount')}</span>
            <SegmentedControl
              name="discount-type"
              aria-label={t('invoice.invoice_discount')}
              value={details.discount_type || 'none'}
              onChange={(v) => setDetails((prev) => ({ ...prev, discount_type: v === 'fixed' || v === 'percentage' ? v : '' }))}
              options={[
                { value: 'none', label: t('invoice.discount_none') },
                { value: 'fixed', label: t('invoice.discount_fixed') },
                { value: 'percentage', label: t('invoice.discount_percentage') },
              ]}
            />
          </div>
          )}
          {canDiscount && details.discount_type && (
            <Input
              name="discount_amount"
              label={t('invoice.discount_amount')}
              type="number"
              min="0"
              step={details.discount_type === 'percentage' ? PERCENT_STEP : units.step}
              inputMode="decimal"
              value={details.discount_amount}
              error={fieldErrors.discount_amount}
              onChange={(e) => {
                setDetails((prev) => ({ ...prev, discount_amount: e.target.value }));
                clearField('discount_amount');
              }}
            />
          )}
          <SuggestedTextarea suggestions="billing_notes" name="notes" label={t('invoice.notes')} maxLength={2000} value={details.notes} error={fieldErrors.notes} onValueChange={(notes) => setDetails((prev) => ({ ...prev, notes }))} />
        </form>
      </Modal>

      <Modal
        open={cancelOpen}
        onClose={() => setCancelOpen(false)}
        title={t('invoice.cancel_title')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setCancelOpen(false)}>{t('common.cancel')}</Button>
            <Button type="submit" form="invoice-cancel-form" isLoading={busy === 'cancel'}>{t('invoice.cancel_confirm')}</Button>
          </>
        }
      >
        <form id="invoice-cancel-form" onSubmit={submitCancel} noValidate className="flex flex-col gap-ds-4">
          {banner && <Alert variant="error">{banner}</Alert>}
          <SuggestedTextarea
            suggestions="billing_notes"
            name="reason"
            label={t('invoice.cancel_reason')}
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

      {canRemind && remindOpen && (
        <SendMessageDialog
          open
          patient={{ id: invoice.patient.id, name: patientName }}
          presetType="payment_reminder"
          related={{ type: 'invoice', id: invoice.id }}
          contextLabel={t('messages.context.invoice', { number: invoiceLabel(invoice, t('invoice.draft')) })}
          onClose={() => setRemindOpen(false)}
        />
      )}
    </div>
  );
}
