import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Banknote, BellRing, Inbox, Plus } from 'lucide-react';
import * as invoicesApi from '../../api/invoices';
import * as patientsApi from '../../api/patients';
import * as paymentsApi from '../../api/payments';
import { isApiError } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { usePermissions } from '../../hooks/usePermissions';
import { formatMoney } from '../../utils/money';
import { personNames } from '../../utils/names';
import {
  Alert, Badge, Button, Skeleton, StatCard, StatsGrid, Table, TableActions, TableBody, TableCard, TableCell, TableEmpty, TableHead, TableHeaderCell, TableRow, useToast,
} from '../ui';
import { ReportMenu } from '../reports/ReportMenu';
import { SendMessageDialog } from '../messages/SendMessageDialog';
import { PaymentDialog } from './PaymentDialog';
import { CreditDueAmount } from './CreditDueAmount';
import { INVOICE_STATUS_VARIANT, invoiceLabel, invoicePath, personName } from './status';
import { loadOrganizationHeader, printPdf } from './reportHeaders';
import { NotInPlanNotice } from '../plan/NotInPlanNotice';

export interface BillingTabProps {
  patient: patientsApi.Patient;
  /** After money moved (a payment, a new draft): the hub reloads its summary (header chip, Overview card). */
  onChanged?: () => void;
}

const PAYABLE = ['issued', 'partially_paid', 'overdue'];

/**
 * 022 US5 (contracts/ui.md *Hub tab billing*): the patient's money — totals, invoices, payments and credit notes, with *Create invoice*,
 * *Record payment* on each open invoice and the *Statement* print. A doctor (Invoices Read `summary`) sees the totals and
 * the invoices of their own visits, without payment rows or actions.
 */
export function BillingTab({ patient, onChanged }: BillingTabProps) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const toast = useToast();
  const { user } = useAuth();
  const { can, canFully } = usePermissions();
  const summaryOnly = !canFully('invoices', 'read');
  const currency = user?.organization?.currency ?? 'SAR';
  const [balance, setBalance] = useState<patientsApi.Balance | null>(null);
  const [invoices, setInvoices] = useState<invoicesApi.InvoiceSummary[]>([]);
  const [payments, setPayments] = useState<paymentsApi.PaymentRow[]>([]);
  const [creditNotes, setCreditNotes] = useState<invoicesApi.PatientCreditNote[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [paying, setPaying] = useState<string | null>(null);
  const [reminding, setReminding] = useState(false);

  const mayReadPayments = !summaryOnly && can('payments', 'read');
  const mayPay = !summaryOnly && can('payments', 'create');
  const mayCreate = !summaryOnly && can('invoices', 'create') && patient.status === 'active';

  const load = useCallback(async () => {
    try {
      const [bal, list, paid, credits] = await Promise.all([
        patientsApi.balance(patient.id),
        invoicesApi.list({ patient_id: patient.id, take: 100 }),
        mayReadPayments ? paymentsApi.list({ patient_id: patient.id, take: 100 }) : Promise.resolve(null),
        // A doctor's summary scope sees no credit notes (as no payments).
        summaryOnly ? Promise.resolve(null) : invoicesApi.creditNotesFor(patient.id),
      ]);
      setBalance(bal);
      setInvoices(list.items);
      setPayments(paid?.items ?? []);
      setCreditNotes(credits?.items ?? []);
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setLoading(false);
    }
  }, [patient.id, mayReadPayments, summaryOnly, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const createInvoice = async () => {
    setCreating(true);
    try {
      const draft = await invoicesApi.create({ patient_id: patient.id });
      onChanged?.();
      navigate(invoicePath(draft.id));
    } catch (err) {
      toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
      setCreating(false);
    }
  };

  const buildStatement = async () => {
    if (!balance) throw new Error('no balance');
    const [{ buildStatementReportBlob }, organization, open] = await Promise.all([
      import('../../reports/StatementReport'),
      loadOrganizationHeader(user?.organization, t('reports.tax_number')),
      invoicesApi.outstandingFor(patient.id),
    ]);
    return buildStatementReportBlob({
      balance,
      outstanding: open.items,
      patient,
      organization,
      currency: balance.currency ?? currency,
      rtl: i18n.language === 'ar',
      language: i18n.language,
      t,
    });
  };

  if (loading) return <Skeleton className="h-40 w-full" />;

  const money = (value: string) => formatMoney(value, balance?.currency ?? currency, i18n.language);
  // 023 US1 (contracts/ui.md *Entry points*): what the patient owes on all open invoices — no single invoice is named.
  const mayRemind = can('messages', 'send') && patient.status === 'active' && !!balance && Number(balance.outstanding) > 0;

  return (
    <div className="space-y-ds-5">
      <NotInPlanNotice module="core.billing" />
      {error && <Alert variant="error">{error}</Alert>}

      <div className="flex flex-wrap items-center justify-between gap-ds-3">
        <h2 className="text-lg font-semibold text-text">{t('billing.title')}</h2>
        <div className="flex flex-wrap items-center gap-ds-2">
          {mayCreate && (
            <Button size="sm" isLoading={creating} onClick={() => void createInvoice()}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              {t('billing.create_invoice')}
            </Button>
          )}
          {mayRemind && (
            <Button size="sm" variant="secondary" onClick={() => setReminding(true)}>
              <BellRing className="h-4 w-4" aria-hidden="true" />
              {t('messages.send_payment_reminder')}
            </Button>
          )}
          {balance && !summaryOnly && (
            <ReportMenu
              label={t('billing.statement')}
              kind="statement"
              patientId={patient.id}
              fileName={`statement-${patient.patient_number}.pdf`}
              buildPdfBlob={buildStatement}
              onPrint={() => void printPdf(buildStatement).catch(() => undefined)}
            />
          )}
        </div>
      </div>
      {/* Reception notes N16 (2026-10-22): a hand-made invoice belongs to no visit and no doctor — the consultation taken this way
          never reached the doctor's income and was charged again by the visit's own draft. Say so where the button is. */}
      {mayCreate && <p className="-mt-ds-3 text-sm text-text-secondary">{t('billing.manual_invoice_hint')}</p>}

      {balance && (
        <StatsGrid className="mb-0">
          <StatCard label={t('billing.outstanding')} value={money(balance.outstanding)} />
          <StatCard label={t('billing.billed')} value={money(balance.billed)} />
          <StatCard label={t('billing.paid')} value={money(balance.paid)} />
          <StatCard label={t('billing.insurer_pending')} value={money(balance.insurer_pending)} hint={Number(balance.credits) > 0 ? t('billing.credits_hint', { amount: money(balance.credits) }) : undefined} />
          {/* MVP §12 rule 20: a credit note on a share already paid — owed back to the patient, apart from what is outstanding. */}
          {Number(balance.credit_due) > 0 && <StatCard label={t('billing.credit_due_patient')} value={money(balance.credit_due)} hint={t('billing.credit_due_hint')} />}
        </StatsGrid>
      )}

      <section aria-labelledby="billing-invoices">
        <h3 id="billing-invoices" className="mb-ds-2 text-md font-semibold text-text">{t('invoice.title')}</h3>
        <TableCard>
          <Table>
            <TableHead>
              <TableRow>
                <TableHeaderCell>{t('invoice.number')}</TableHeaderCell>
                <TableHeaderCell>{t('invoice.date')}</TableHeaderCell>
                <TableHeaderCell>{t('invoice.total')}</TableHeaderCell>
                <TableHeaderCell>{t('invoice.patient_balance')}</TableHeaderCell>
                <TableHeaderCell>{t('invoice.status_label')}</TableHeaderCell>
                <TableHeaderCell>{t('common.actions')}</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {invoices.length === 0 ? (
                <TableEmpty message={t('billing.no_invoices')} colSpan={6} icon={<Inbox />} />
              ) : (
                invoices.map((invoice) => (
                  <TableRow key={invoice.id}>
                    <TableCell><span dir="ltr">{invoiceLabel(invoice, t('invoice.draft'))}</span></TableCell>
                    <TableCell><span dir="ltr">{invoice.invoice_date}</span></TableCell>
                    <TableCell>{money(invoice.total)}</TableCell>
                    <TableCell>
                      {Number(invoice.patient_balance) < 0 ? <CreditDueAmount amount={invoice.patient_balance} currency={balance?.currency ?? currency} /> : money(invoice.patient_balance)}
                    </TableCell>
                    <TableCell><Badge variant={INVOICE_STATUS_VARIANT[invoice.status]}>{t(`invoice.status.${invoice.status}`)}</Badge></TableCell>
                    <TableCell>
                      <TableActions>
                        {mayPay && PAYABLE.includes(invoice.status) && Number(invoice.patient_balance) > 0 && (
                          <Button size="sm" aria-label={t('payment.record_named', { number: invoiceLabel(invoice, t('invoice.draft')) })} onClick={() => setPaying(invoice.id)}>
                            <Banknote className="h-4 w-4" aria-hidden="true" />
                            {t('payment.record')}
                          </Button>
                        )}
                        <Button size="sm" variant="ghost" aria-label={t('invoice.open_named', { number: invoiceLabel(invoice, t('invoice.draft')) })} onClick={() => navigate(invoicePath(invoice.id))}>
                          {t('invoice.open')}
                        </Button>
                      </TableActions>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </TableCard>
      </section>

      {mayReadPayments && (
        <section aria-labelledby="billing-payments">
          <h3 id="billing-payments" className="mb-ds-2 text-md font-semibold text-text">{t('payment.title')}</h3>
          <TableCard>
            <Table>
              <TableHead>
                <TableRow>
                  <TableHeaderCell>{t('invoice.number')}</TableHeaderCell>
                  <TableHeaderCell>{t('invoice.date')}</TableHeaderCell>
                  <TableHeaderCell>{t('payment.invoice')}</TableHeaderCell>
                  <TableHeaderCell>{t('invoice.method')}</TableHeaderCell>
                  <TableHeaderCell>{t('invoice.amount')}</TableHeaderCell>
                  {/* 052 (MVP v1.50 §12 rule 35): who recorded each payment or refund. */}
                  <TableHeaderCell>{t('payment.received_by')}</TableHeaderCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {payments.length === 0 ? (
                  <TableEmpty message={t('payment.empty')} colSpan={6} icon={<Inbox />} />
                ) : (
                  payments.map((p) => (
                    <TableRow key={p.id}>
                      <TableCell><span dir="ltr">{p.payment_number}</span></TableCell>
                      <TableCell><span dir="ltr">{p.payment_date}</span></TableCell>
                      <TableCell><span dir="ltr">{p.invoice_number ?? '—'}</span></TableCell>
                      <TableCell>{t(`payment.method.${p.payment_method}`)}</TableCell>
                      <TableCell>{p.kind === 'refund' ? `− ${money(p.amount)}` : money(p.amount)}</TableCell>
                      <TableCell data-testid="received-by">{p.received_by_user ? personName(p.received_by_user, i18n.language) : '—'}</TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </TableCard>
        </section>
      )}

      {!summaryOnly && creditNotes.length > 0 && (
        <section aria-labelledby="billing-credit-notes">
          <h3 id="billing-credit-notes" className="mb-ds-2 text-md font-semibold text-text">{t('invoice.credit_notes')}</h3>
          <TableCard>
            <Table>
              <TableHead>
                <TableRow>
                  <TableHeaderCell>{t('invoice.number')}</TableHeaderCell>
                  <TableHeaderCell>{t('invoice.date')}</TableHeaderCell>
                  <TableHeaderCell>{t('payment.invoice')}</TableHeaderCell>
                  <TableHeaderCell>{t('invoice.reason')}</TableHeaderCell>
                  <TableHeaderCell>{t('invoice.amount')}</TableHeaderCell>
                  <TableHeaderCell>{t('common.actions')}</TableHeaderCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {creditNotes.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell><span dir="ltr">{c.credit_number}</span></TableCell>
                    <TableCell><span dir="ltr">{c.created_at.slice(0, 10)}</span></TableCell>
                    <TableCell><span dir="ltr">{c.invoice_number ?? '—'}</span></TableCell>
                    <TableCell>{c.reason}</TableCell>
                    <TableCell>{`− ${money(String(Number(c.patient_amount) + Number(c.insurer_amount)))}`}</TableCell>
                    <TableCell>
                      <TableActions>
                        <Button size="sm" variant="ghost" aria-label={t('invoice.open_named', { number: c.invoice_number ?? '' })} onClick={() => navigate(invoicePath(c.invoice_id))}>
                          {t('invoice.open')}
                        </Button>
                      </TableActions>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableCard>
        </section>
      )}

      {paying && (
        <PaymentDialog
          open
          invoiceId={paying}
          onClose={() => {
            setPaying(null);
            void load();
            onChanged?.();
          }}
        />
      )}

      {mayRemind && reminding && balance && (
        <SendMessageDialog
          open
          patient={{ id: patient.id, name: personNames(patient, i18n.language).primary }}
          presetType="payment_reminder"
          contextLabel={t('messages.context.balance', { amount: money(balance.outstanding) })}
          onClose={() => setReminding(false)}
        />
      )}
    </div>
  );
}

export default BillingTab;
