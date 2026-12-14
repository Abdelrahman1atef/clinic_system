import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Inbox, Landmark } from 'lucide-react';
import * as insurerApi from '../api/insurer-payments';
import * as insuranceApi from '../api/insurance-companies';
import { isApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { usePermissions } from '../hooks/usePermissions';
import { useCurrency } from '../hooks/useCurrency';
import { formatMoney, magnitude } from '../utils/money';
import { toMinor } from '../utils/currencyUnits';
import { InsurerPaymentDialog } from '../components/billing/InsurerPaymentDialog';
import { ReverseInsurerPaymentDialog } from '../components/billing/ReverseInsurerPaymentDialog';
import { InsurerAllocationRequestDialog } from '../components/billing/InsurerAllocationRequestDialog';
import { InsurerReversalRequestDialog } from '../components/billing/InsurerReversalRequestDialog';
import { InsurerApprovalRequestsDialog } from '../components/billing/InsurerApprovalRequestsDialog';
import { CreditDueAmount } from '../components/billing/CreditDueAmount';
import { invoicePath } from '../components/billing/status';
import {
  Alert, Badge, Button, FilterBar, FilterBarItem, PageHeader, Select, Skeleton, StatCard, StatsGrid, Table, TableBody, TableCard, TableCell, TableEmpty, TableHead, TableHeaderCell, TableRow, useToast,
} from '../components/ui';

/**
 * 022 US8 (contracts/ui.md *InsurerReceivables*; MVP v1.17 §12 rule 22): what one insurance company still owes — ageing buckets
 * and its open invoices — with *Record insurer payment* (Invoices Update) opening the allocation dialog. Invoices Read.
 * A row below zero is a credit due to the insurer (rule 20: a credit note on a share it had already paid): shown positive with a
 * *Credit due* chip, out of the ageing, and summed apart with the net.
 */
export default function InsurerReceivables() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const { can } = usePermissions();
  const { user } = useAuth();
  const { digits } = useCurrency();
  const [companies, setCompanies] = useState<insuranceApi.InsuranceCompany[]>([]);
  const [companyId, setCompanyId] = useState('');
  const [data, setData] = useState<insurerApi.Receivables | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [paying, setPaying] = useState(false);
  const [payments, setPayments] = useState<insurerApi.InsurerPayment[]>([]);
  const [reversing, setReversing] = useState<insurerApi.InsurerPayment | null>(null);
  const [allocating, setAllocating] = useState<insurerApi.InsurerPayment | null>(null);
  const [requestingReversal, setRequestingReversal] = useState<insurerApi.InsurerPayment | null>(null);
  const [approvalQueueOpen, setApprovalQueueOpen] = useState(false);
  const canRequestInsurerDecisions = can('invoices', 'update') && can('care_episodes', 'financial_request');
  const canApproveInsurerDecisions = can('invoices', 'update') && can('care_episodes', 'financial_decide');

  useEffect(() => {
    // Every company, inactive ones too: a company that stopped being offered may still owe money.
    insuranceApi
      .list(true)
      .then((list) => {
        setCompanies(list);
        if (list.length > 0) setCompanyId((current) => current || list[0].id);
      })
      .catch((err: unknown) => setError(isApiError(err) ? err.message : t('errors.unexpected')));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const load = useCallback(async () => {
    if (!companyId) return;
    setLoading(true);
    try {
      const [receivables, page] = await Promise.all([insurerApi.receivables(companyId), insurerApi.list(companyId)]);
      setData(receivables);
      setPayments(page.items);
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setLoading(false);
    }
  }, [companyId, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const money = (v: string) => formatMoney(v, data?.currency ?? 'SAR', i18n.language);
  const nameOf = (c: { name: string; name_ar: string | null }) => (i18n.language === 'ar' && c.name_ar ? c.name_ar : c.name);
  const owed = data ? insurerApi.owedRows(data.invoices) : [];
  const hasCredit = !!data && Number(data.credit_due) > 0;

  return (
    <div>
      <PageHeader
        title={t('receivables.title')}
        icon={<Landmark />}
        subtitle={t('receivables.subtitle')}
        actions={
          <div className="flex gap-ds-2">
            {can('invoices', 'update') && <Button size="sm" disabled={owed.length === 0} onClick={() => setPaying(true)}>
              {t('receivables.record')}
            </Button>}
            {(canRequestInsurerDecisions || canApproveInsurerDecisions) && <Button size="sm" variant="secondary" onClick={() => setApprovalQueueOpen(true)}>
              {t('insurerApproval.queueTitle')}
            </Button>}
          </div>
        }
      />
      {error && <Alert variant="error" className="mb-ds-4">{error}</Alert>}

      <FilterBar>
        <FilterBarItem>
          <Select
            name="receivables-company"
            aria-label={t('receivables.company')}
            value={companyId}
            onChange={(e) => setCompanyId(e.target.value)}
            options={companies.map((c) => ({ value: c.id, label: nameOf(c) }))}
          />
        </FilterBarItem>
      </FilterBar>

      {data && (
        <StatsGrid>
          <StatCard label={t('receivables.ageing.d0_30')} value={money(data.ageing.d0_30)} />
          <StatCard label={t('receivables.ageing.d31_60')} value={money(data.ageing.d31_60)} />
          <StatCard label={t('receivables.ageing.d61_90')} value={money(data.ageing.d61_90)} />
          <StatCard label={t('receivables.ageing.d90_plus')} value={money(data.ageing.d90_plus)} />
        </StatsGrid>
      )}
      {data && (
        <div className="mb-ds-4 flex flex-col gap-ds-1">
          <p className="text-md font-semibold text-text">{t('receivables.total', { amount: money(data.total) })}</p>
          {hasCredit && (
            <>
              <p className="text-md font-semibold text-info-text">{t('receivables.credit_due', { amount: money(data.credit_due) })}</p>
              <p className="text-md font-semibold text-text">
                {Number(data.net) < 0 ? t('receivables.net_credit', { amount: money(magnitude(data.net)) }) : t('receivables.net', { amount: money(data.net) })}
              </p>
              <p className="text-sm text-text-secondary">{t('receivables.credit_note')}</p>
            </>
          )}
        </div>
      )}

      <TableCard>
        <Table>
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('invoice.number')}</TableHeaderCell>
              <TableHeaderCell>{t('invoice.date')}</TableHeaderCell>
              <TableHeaderCell>{t('invoice.patient')}</TableHeaderCell>
              <TableHeaderCell>{t('receivables.age')}</TableHeaderCell>
              <TableHeaderCell>{t('invoice.insurer_balance')}</TableHeaderCell>
              <TableHeaderCell>{t('accounting.payer_review.title')}</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {loading && !data ? (
              <TableRow>
                <TableCell colSpan={6}><Skeleton /></TableCell>
              </TableRow>
            ) : !data || data.invoices.length === 0 ? (
              <TableEmpty message={t('receivables.empty')} colSpan={6} icon={<Inbox />} />
            ) : (
              data.invoices.map((inv) => (
                <TableRow openOnClick key={inv.id}>
                  <TableCell>
                    <Link data-row-details className="text-primary underline-offset-2 hover:underline" to={invoicePath(inv.id)}><span dir="ltr">{inv.invoice_number ?? '—'}</span></Link>
                  </TableCell>
                  <TableCell><span dir="ltr">{inv.invoice_date}</span></TableCell>
                  <TableCell>{i18n.language === 'ar' && inv.patient.name_ar ? inv.patient.name_ar : inv.patient.name}</TableCell>
                  <TableCell>{t('receivables.days', { count: inv.age_days })}</TableCell>
                  <TableCell>
                    {Number(inv.insurer_balance) < 0 ? <CreditDueAmount amount={inv.insurer_balance} currency={data.currency} /> : money(inv.insurer_balance)}
                  </TableCell>
                  <TableCell>{can('invoices', 'update') && Number(inv.insurer_balance) > 0 && <Link data-row-details className="text-primary underline-offset-2 hover:underline"
                    to={{ pathname: '/billing/accounting/payers', search: `?invoice=${encodeURIComponent(inv.id)}` }}>{t('accounting.payer_review.open_invoice')}</Link>}</TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </TableCard>

      {data && payments.length > 0 && (
        <>
          <h2 className="mb-ds-2 mt-ds-6 text-lg font-semibold text-text">{t('receivables.payments_title')}</h2>
          <TableCard>
            <Table>
              <TableHead>
                <TableRow>
                  <TableHeaderCell>{t('receivables.payment_number')}</TableHeaderCell>
                  <TableHeaderCell>{t('invoice.date')}</TableHeaderCell>
                  <TableHeaderCell>{t('receivables.method_label')}</TableHeaderCell>
                  <TableHeaderCell>{t('invoice.amount')}</TableHeaderCell>
                  <TableHeaderCell><span className="sr-only">{t('receivables.reverse')}</span></TableHeaderCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {payments.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell><span dir="ltr">{p.payment_number}</span></TableCell>
                    <TableCell><span dir="ltr">{p.payment_date}</span></TableCell>
                    <TableCell>{t(`receivables.method.${p.method}`)}</TableCell>
                    <TableCell>{money(p.amount)}</TableCell>
                    <TableCell>
                      {p.reversed_at ? (
                        <div className="flex flex-col items-start gap-ds-1">
                          <Badge variant="warning">{t('receivables.reversed')}</Badge>
                          {p.reversal_reason && <span className="text-sm text-text-secondary">{p.reversal_reason}</span>}
                        </div>
                      ) : (
                        <div className="flex flex-wrap gap-ds-2">
                          {can('invoices', 'update') && p.can_reverse_directly && <Button size="sm" variant="secondary" onClick={() => setReversing(p)}>{t('receivables.reverse')}</Button>}
                          {canRequestInsurerDecisions && p.allocations.reduce((sum, item) => sum + toMinor(item.amount, digits), 0) < toMinor(p.amount, digits) &&
                            <Button size="sm" variant="secondary" onClick={() => setAllocating(p)}>{t('insurerApproval.requestAllocation')}</Button>}
                          {canRequestInsurerDecisions && p.allocations.length > 0 &&
                            <Button size="sm" variant="secondary" onClick={() => setRequestingReversal(p)}>{t('insurerApproval.requestReversal')}</Button>}
                        </div>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableCard>
        </>
      )}

      <ReverseInsurerPaymentDialog
        open={!!reversing}
        payment={reversing}
        currency={data?.currency ?? 'SAR'}
        onClose={() => setReversing(null)}
        onSaved={(payment) => {
          setReversing(null);
          toast.show({ variant: 'success', message: t('receivables.reversed_done', { number: payment.payment_number }) });
          void load();
        }}
      />

      <InsurerAllocationRequestDialog open={!!allocating} payment={allocating} receivables={data} onClose={() => setAllocating(null)}
        onSaved={() => {
          setAllocating(null);
          toast.show({ variant: 'success', message: t('insurerApproval.requestSubmitted') });
          void load();
        }} />

      <InsurerReversalRequestDialog open={!!requestingReversal} payment={requestingReversal} currency={data?.currency ?? 'SAR'}
        onClose={() => setRequestingReversal(null)} onSaved={() => {
          setRequestingReversal(null);
          toast.show({ variant: 'success', message: t('insurerApproval.requestSubmitted') });
          void load();
        }} />

      {approvalQueueOpen && <InsurerApprovalRequestsDialog userId={user?.id ?? ''} canApprove={canApproveInsurerDecisions}
        canRequest={canRequestInsurerDecisions} onClose={() => setApprovalQueueOpen(false)} onChanged={() => { void load(); }} />}

      <InsurerPaymentDialog
        open={paying}
        receivables={data}
        onClose={() => setPaying(false)}
        onSaved={(payment) => {
          setPaying(false);
          toast.show({ variant: 'success', message: t('receivables.recorded', { number: payment.payment_number }) });
          void load();
        }}
      />
    </div>
  );
}
