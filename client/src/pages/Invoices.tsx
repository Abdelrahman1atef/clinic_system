import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Banknote, Inbox, Receipt } from 'lucide-react';
import * as invoicesApi from '../api/invoices';
import * as insuranceApi from '../api/insurance-companies';
import * as billingApi from '../api/billing';
import * as patientsApi from '../api/patients';
import { isApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { usePermissions } from '../hooks/usePermissions';
import { formatMoney } from '../utils/money';
import { dateLocale, localToday } from '../utils/date';
import PatientPicker from '../components/patients/PatientPicker';
import { INVOICE_STATUS_VARIANT, invoiceLabel, invoicePath, personName } from '../components/billing/status';
import { VisitsToInvoicePanel } from '../components/billing/VisitsToInvoicePanel';
import { BillsToCollectPanel } from '../components/billing/BillsToCollectPanel';
import { useBillAlerts } from '../components/billing/BillAlerts';
import { buildPaymentTicketBlob } from '../components/billing/ticketPdf';
import { ReportMenu } from '../components/reports/ReportMenu';
import { PaymentDialog } from '../components/billing/PaymentDialog';
import { RefundRequestsDialog } from '../components/billing/RefundRequestsDialog';
import { ManualCreditRequestsDialog } from '../components/billing/ManualCreditRequestsDialog';
import { PatientCreditApplicationRequestsDialog } from '../components/billing/PatientCreditApplicationRequestsDialog';
import { VisitWaiverRequestsDialog } from '../components/billing/VisitWaiverRequestsDialog';
import {
  Alert, Badge, Button, Checkbox, FilterBar, FilterBarItem, Input, PageHeader, Pagination, SegmentedControl, Select, Skeleton, Table, TableActions, TableBody, TableCard, TableCell, TableEmpty,
  TableHead, TableHeaderCell, TableRow,
} from '../components/ui';

const PAGE_SIZE = 20;
const STATUSES: invoicesApi.InvoiceStatus[] = ['draft', 'issued', 'partially_paid', 'paid', 'overdue', 'cancelled', 'refunded'];
const PAYABLE: invoicesApi.InvoiceStatus[] = ['issued', 'partially_paid', 'overdue'];

/**
 * 022 US2 (contracts/ui.md *Invoices*): the invoice list with its filters — status, dates, patient, provider, insurer and
 * overdue. A doctor's list holds the invoices of their own visits only (Invoices Read `summary`). MVP v1.17 §12 rule 27 (revised
 * 2026-10-08): a second view, *Visits to invoice*, lists completed visits not invoiced, with no charge, or with a stale draft.
 */
export default function Invoices() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const { can, canFully } = usePermissions();
  const currency = user?.organization?.currency ?? 'SAR';
  const locale = dateLocale(i18n.language);
  const [items, setItems] = useState<invoicesApi.InvoiceSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [patient, setPatient] = useState<patientsApi.Patient | null>(null);
  const [providerId, setProviderId] = useState('');
  const [insurerId, setInsurerId] = useState('');
  const [overdue, setOverdue] = useState(false);
  // 063: the e-invoice state filter - offered only to a clinic that has e-invoicing set up (it holds E-invoicing Read).
  const [einvoiceStatus, setEinvoiceStatus] = useState('');
  const [providers, setProviders] = useState<billingApi.PersonRef[]>([]);
  const [insurers, setInsurers] = useState<insuranceApi.InsuranceCompany[]>([]);
  const canPickPeople = can('patients', 'read');
  const [searchParams, setSearchParams] = useSearchParams();
  // Audit F-035: the list opens on the status in the address (`?status=overdue`, from a link or a reload); an unknown value is ignored.
  const [status, setStatus] = useState(() => {
    const asked = searchParams.get('status');
    return STATUSES.includes(asked as invoicesApi.InvoiceStatus) ? (asked as string) : '';
  });
  const changeStatus = (next: string) => {
    setStatus(next);
    setPage(1);
    setSearchParams(
      (current) => {
        const params = new URLSearchParams(current);
        if (next) params.set('status', next);
        else params.delete('status');
        return params;
      },
      { replace: true }
    );
  };
  // 060: a third view, *Bills to collect* (`?view=to-collect`) — the desk's list of every bill with something to pay.
  const requested = searchParams.get('view');
  const canCollect = useBillAlerts().eligible;
  const view: 'invoices' | 'visits' | 'to-collect' = requested === 'invoices' ? 'invoices' : requested === 'visits' ? 'visits' : canCollect ? 'to-collect' : 'invoices';
  const setView = (next: 'invoices' | 'visits' | 'to-collect') => {
    const params = new URLSearchParams({ view: next });
    if (next === 'invoices' && status) params.set('status', status);
    setSearchParams(params, { replace: true });
  };
  // A doctor's list is already their own visits (Invoices Read `summary`); the provider filter is for the accounts desk — 050 (MVP
  // v1.48 §20): it comes from the provider-income picker, an income view, so it needs full Income Read (never the Receptionist).
  const readsAnyIncome = canFully('income', 'read');
  const canFilterProvider = readsAnyIncome && !!providers.length;
  // Reception notes N9 (2026-10-22): payment straight from the list — an issued invoice with a balance, or a draft that the
  // payment dialog issues first (Invoices Create) — instead of *Open* → *Issue* → *Record payment*.
  const [paying, setPaying] = useState<string | null>(null);
  const [refundRequestsOpen, setRefundRequestsOpen] = useState(false);
  const canDecideRefunds = can('payments', 'refund') && can('care_episodes', 'financial_decide');
  const [manualCreditRequestsOpen, setManualCreditRequestsOpen] = useState(false);
  const [patientCreditApplicationsOpen, setPatientCreditApplicationsOpen] = useState(false);
  const [visitWaiverRequestsOpen, setVisitWaiverRequestsOpen] = useState(false);
  const canRequestManualCredits = can('care_episodes', 'financial_request');
  const canDecideManualCredits = can('invoices', 'update') && can('care_episodes', 'financial_decide');
  const canRequestPatientCreditApplications = can('invoices', 'update') && can('payments', 'create') && can('care_episodes', 'financial_request');
  const canDecidePatientCreditApplications = can('invoices', 'update') && can('care_episodes', 'financial_decide');
  const canRequestVisitWaivers = can('invoices', 'update') && can('care_episodes', 'financial_request');
  const canDecideVisitWaivers = can('invoices', 'update') && can('care_episodes', 'financial_decide');
  const payableNow = (invoice: invoicesApi.InvoiceSummary) =>
    can('payments', 'create') &&
    (invoice.status === 'draft' ? can('invoices', 'create') : PAYABLE.includes(invoice.status) && Number(invoice.patient_balance) > 0);

  useEffect(() => {
    // The doctor list comes from the provider-income picker (050: Income Read at full scope), so the accounts desk (no
    // Appointments Read) has it too. One day's window keeps the figures it also computes small.
    if (readsAnyIncome) {
      const day = localToday();
      billingApi
        .providerIncome({ from: day, to: day })
        .then((income) => setProviders(income.providers))
        .catch(() => undefined);
    }
    insuranceApi.list().then(setInsurers).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await invoicesApi.list({
        status: (status || undefined) as invoicesApi.InvoiceStatus | undefined,
        from: from || undefined,
        to: to || undefined,
        patient_id: patient?.id,
        provider_id: providerId || undefined,
        insurance_company_id: insurerId || undefined,
        overdue: overdue || undefined,
        einvoice_status: (einvoiceStatus || undefined) as invoicesApi.InvoiceQuery['einvoice_status'],
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
      });
      setItems(result.items);
      setTotal(result.total);
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setLoading(false);
    }
  }, [status, from, to, patient, providerId, insurerId, overdue, einvoiceStatus, page, t]);

  useEffect(() => {
    if (view === 'invoices') void load();
  }, [load, view]);

  const filter = <T,>(setter: (v: T) => void) => (v: T) => {
    setter(v);
    setPage(1);
  };

  // MVP v1.17 §12 rule 27 (R11): the page's second view, *Visits to invoice* — one click from the invoice list (`?view=visits`).
  const viewSwitch = (
    <div className="mb-ds-4">
      <SegmentedControl
        name="invoices-view"
        aria-label={t('visitsToInvoice.view')}
        value={view}
        onChange={(v) => v && setView(v)}
        options={[
          ...(canCollect ? [{ value: 'to-collect' as const, label: t('bill_alerts.tab') }] : []),
          { value: 'invoices', label: t('visitsToInvoice.tab_invoices') },
          { value: 'visits', label: t('visitsToInvoice.tab_visits') },
        ]}
      />
    </div>
  );

  if (view === 'to-collect') {
    return (
      <div>
        <PageHeader title={t('invoice.title')} icon={<Receipt />} />
        {viewSwitch}
        <BillsToCollectPanel />
      </div>
    );
  }

  if (view === 'visits') {
    return (
      <div>
        <PageHeader title={t('invoice.title')} icon={<Receipt />} />
        {viewSwitch}
        <VisitsToInvoicePanel providers={readsAnyIncome ? providers : []} />
      </div>
    );
  }

  return (
    <div>
      <PageHeader title={t('invoice.title')} icon={<Receipt />} subtitle={t('invoice.subtitle', { count: total })} />
      {can('payments', 'refund') && <Button className="mb-ds-4" variant="secondary" onClick={() => setRefundRequestsOpen(true)}>
        {t('refundApproval.title')}
      </Button>}
      {(canRequestManualCredits || canDecideManualCredits) && <Button className="mb-ds-4 ms-ds-2" variant="secondary" onClick={() => setManualCreditRequestsOpen(true)}>
        {t('manualCreditApproval.title')}
      </Button>}
      {(canRequestPatientCreditApplications || canDecidePatientCreditApplications) && <Button className="mb-ds-4 ms-ds-2" variant="secondary" onClick={() => setPatientCreditApplicationsOpen(true)}>
        {t('patientCreditApplication.title')}
      </Button>}
      {(canRequestVisitWaivers || canDecideVisitWaivers) && <Button className="mb-ds-4 ms-ds-2" variant="secondary" onClick={() => setVisitWaiverRequestsOpen(true)}>
        {t('visitWaiverApproval.title')}
      </Button>}
      {viewSwitch}
      {error && <Alert variant="error" className="mb-ds-4">{error}</Alert>}

      <FilterBar>
        {canPickPeople && <FilterBarItem className="min-w-[min(100%,22rem)] basis-[24rem] flex-[2_1_24rem]">
          <PatientPicker value={patient} onChange={filter(setPatient)} onError={(err) => setError(isApiError(err) ? err.message : t('errors.unexpected'))} />
        </FilterBarItem>}
        <FilterBarItem>
          <Select
            name="invoice-status"
            aria-label={t('invoice.status_label')}
            value={status}
            onChange={(e) => changeStatus(e.target.value)}
            options={[{ value: '', label: t('invoice.all_statuses') }, ...STATUSES.map((s) => ({ value: s, label: t(`invoice.status.${s}`) }))]}
          />
        </FilterBarItem>
        <FilterBarItem>
          <Input name="invoice-from" type="date" dir="ltr" aria-label={t('invoice.from')} value={from} onChange={(e) => filter(setFrom)(e.target.value)} />
        </FilterBarItem>
        <FilterBarItem>
          <Input name="invoice-to" type="date" dir="ltr" aria-label={t('invoice.to')} value={to} onChange={(e) => filter(setTo)(e.target.value)} />
        </FilterBarItem>
        {canFilterProvider && (
          <FilterBarItem>
            <Select
              name="invoice-provider"
              aria-label={t('invoice.provider')}
              value={providerId}
              onChange={(e) => filter(setProviderId)(e.target.value)}
              options={[{ value: '', label: t('invoice.all_providers') }, ...providers.map((p) => ({ value: p.id, label: personName(p, i18n.language) }))]}
            />
          </FilterBarItem>
        )}
        <FilterBarItem>
          <Select
            name="invoice-insurer"
            aria-label={t('invoice.insurer')}
            value={insurerId}
            onChange={(e) => filter(setInsurerId)(e.target.value)}
            options={[{ value: '', label: t('invoice.all_insurers') }, ...insurers.map((c) => ({ value: c.id, label: personName(c, i18n.language) }))]}
          />
        </FilterBarItem>
        {can('einvoicing', 'read') && (
          <FilterBarItem>
            <Select
              name="invoice-einvoice"
              aria-label={t('einvoicing.filter_label')}
              value={einvoiceStatus}
              onChange={(e) => filter(setEinvoiceStatus)(e.target.value)}
              options={[{ value: '', label: t('einvoicing.filter_all') }, ...(['none', 'pending', 'reported', 'cleared', 'rejected'] as const).map((s) => ({ value: s, label: t(`einvoicing.filter_states.${s}`) }))]}
            />
          </FilterBarItem>
        )}
        <FilterBarItem>
          <Checkbox name="invoice-overdue" label={t('invoice.overdue_only')} checked={overdue} onChange={(e) => filter(setOverdue)(e.target.checked)} />
        </FilterBarItem>
      </FilterBar>

      <TableCard>
        <p className="border-b border-border bg-surface-subtle px-ds-3 py-ds-2 text-xs text-text-secondary md:hidden" aria-hidden="true">{i18n.language.startsWith('ar') ? 'اسحب الجدول أفقيًا لعرض باقي الأعمدة' : 'Swipe horizontally to see the remaining columns'} <span aria-hidden="true">↔</span></p>
        <Table scrollContainerClassName="max-h-[65vh] overflow-auto" rowOffset={(page - 1) * PAGE_SIZE} className="w-full min-w-[1180px] text-[13px] [@media(max-width:1100px)]:min-w-[1080px] [@media(max-width:900px)]:min-w-[980px] [@media(max-width:700px)]:min-w-[900px] [@media(max-width:700px)]:text-xs [@media(max-width:550px)]:min-w-[820px] [@media(max-width:550px)]:[&_td]:px-2 [@media(max-width:550px)]:[&_th]:px-2 [&_td]:px-ds-3 [&_th]:px-ds-3">
          <TableHead className="sticky top-0 z-30 bg-surface shadow-sm [&>tr]:bg-surface [&_th]:bg-surface">
            <TableRow>
              <TableHeaderCell className="text-start">{t('common.actions')}</TableHeaderCell>
              <TableHeaderCell>{t('invoice.number')}</TableHeaderCell>
              <TableHeaderCell>{t('invoice.visit_date')}</TableHeaderCell>
              <TableHeaderCell>{t('invoice.issued_on')}</TableHeaderCell>
              <TableHeaderCell>{t('invoice.latest_collection')}</TableHeaderCell>
              <TableHeaderCell>{t('payment.received_by')}</TableHeaderCell>
              <TableHeaderCell>{t('invoice.patient')}</TableHeaderCell>
              <TableHeaderCell>{t('invoice.provider')}</TableHeaderCell>
              <TableHeaderCell>{t('invoice.total')}</TableHeaderCell>
              <TableHeaderCell>{t('invoice.amount_paid')}</TableHeaderCell>
              <TableHeaderCell>{t('invoice.patient_balance')}</TableHeaderCell>
              <TableHeaderCell>{t('invoice.insurer_balance')}</TableHeaderCell>
              <TableHeaderCell>{t('invoice.status_label')}</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {loading && items.length === 0 ? (
              <TableRow>
                  <TableCell colSpan={13}><Skeleton /></TableCell>
              </TableRow>
            ) : items.length === 0 ? (
              <TableEmpty message={t('invoice.empty')} colSpan={13} icon={<Inbox />} />
            ) : (
              items.map((invoice) => (
                <TableRow openOnClick key={invoice.id}>
                  {/* Final walk 2026-10-23: number, date and names never break mid-token — the table scrolls sideways instead. */}
                  <TableCell>
                    <TableActions className="justify-start">
                      {payableNow(invoice) && (
                        <Button size="sm" aria-label={t(invoice.status === 'draft' ? 'payment.take_named' : 'payment.record_named', { number: invoiceLabel(invoice, t('invoice.draft')) })} onClick={() => setPaying(invoice.id)}>
                          <Banknote className="h-4 w-4" aria-hidden="true" />
                          {invoice.status === 'draft' ? t('payment.take') : t('payment.record')}
                        </Button>
                      )}
                      {can('payments', 'read') && invoice.latest_collection?.id && (
                        <ReportMenu label={t('invoice.print_latest_ticket')} kind="ticket" patientId={invoice.patient.id} subjectId={invoice.latest_collection.id} encounterId={invoice.encounter_id} fileName={`${invoice.latest_collection.number}-ticket.pdf`} buildPdfBlob={() => buildPaymentTicketBlob({ paymentId: invoice.latest_collection?.id ?? '', copy: true, organization: user?.organization, rtl: i18n.language.startsWith('ar'), language: i18n.language, t })} />
                      )}
                    </TableActions>
                  </TableCell>
                  <TableCell className="whitespace-nowrap"><Link data-row-details to={invoicePath(invoice.id)} className="hover:underline"><span dir="ltr">{invoiceLabel(invoice, t('invoice.draft'))}</span></Link></TableCell>
                  <TableCell className="whitespace-nowrap">{invoice.visit_date
                    ? new Date(invoice.visit_date).toLocaleDateString(locale, { timeZone: 'UTC', dateStyle: 'medium' })
                    : invoice.appointment ? new Date(invoice.appointment.start_time).toLocaleDateString(locale, { timeZone: invoice.timezone, dateStyle: 'medium' }) : '—'}</TableCell>
                  <TableCell className="whitespace-nowrap">{invoice.issued_at ? new Date(invoice.issued_at).toLocaleDateString(locale, { timeZone: invoice.timezone, dateStyle: 'medium' }) : '—'}</TableCell>
                  <TableCell className="whitespace-nowrap">{invoice.latest_collection
                    ? new Date(invoice.latest_collection.recorded_at).toLocaleString(locale, { timeZone: invoice.timezone, dateStyle: 'medium', timeStyle: 'short' })
                    : '—'}</TableCell>
                  <TableCell className="whitespace-nowrap">{invoice.latest_collection ? personName(invoice.latest_collection.collector, i18n.language) : '—'}</TableCell>
                  <TableCell className="whitespace-nowrap">{personName(invoice.patient, i18n.language)}</TableCell>
                  <TableCell className="whitespace-nowrap">{invoice.provider ? personName(invoice.provider, i18n.language) : '—'}</TableCell>
                  <TableCell>{formatMoney(invoice.total, currency, i18n.language)}</TableCell>
                  <TableCell>{invoice.paid_amount == null ? '—' : formatMoney(invoice.paid_amount, currency, i18n.language)}</TableCell>
                  <TableCell>{formatMoney(invoice.patient_balance, currency, i18n.language)}</TableCell>
                  <TableCell>{formatMoney(invoice.insurer_balance, currency, i18n.language)}</TableCell>
                  <TableCell><Badge variant={INVOICE_STATUS_VARIANT[invoice.status]}>{t(`invoice.status.${invoice.status}`)}</Badge></TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
        <Pagination page={page} pageCount={Math.max(1, Math.ceil(total / PAGE_SIZE))} onChange={setPage} />
      </TableCard>

      {paying && (
        <PaymentDialog
          open
          invoiceId={paying}
          onClose={() => {
            setPaying(null);
            void load();
          }}
        />
      )}
      {refundRequestsOpen && <RefundRequestsDialog userId={user?.id ?? ''} canRequest={can('payments', 'refund')} canApprove={canDecideRefunds} onClose={() => setRefundRequestsOpen(false)} />}
      {manualCreditRequestsOpen && <ManualCreditRequestsDialog userId={user?.id ?? ''} canApprove={canDecideManualCredits}
        canRequest={canRequestManualCredits} onClose={() => setManualCreditRequestsOpen(false)} />}
      {patientCreditApplicationsOpen && <PatientCreditApplicationRequestsDialog userId={user?.id ?? ''}
        canRequest={canRequestPatientCreditApplications} canAuthorize={canRequestPatientCreditApplications} canApprove={canDecidePatientCreditApplications}
        onClose={() => setPatientCreditApplicationsOpen(false)} onChanged={() => { void load(); }} />}
      {visitWaiverRequestsOpen && <VisitWaiverRequestsDialog userId={user?.id ?? ''} canApprove={canDecideVisitWaivers}
        canRequest={canRequestVisitWaivers} onClose={() => setVisitWaiverRequestsOpen(false)} />}
    </div>
  );
}
