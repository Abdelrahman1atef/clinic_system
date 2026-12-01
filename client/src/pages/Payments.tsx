import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Banknote, Inbox } from 'lucide-react';
import * as paymentsApi from '../api/payments';
import { RefundDialog } from '../components/billing/RefundDialog';
import * as patientsApi from '../api/patients';
import { isApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { usePermissions } from '../hooks/usePermissions';
import { formatMoney } from '../utils/money';
import PatientPicker from '../components/patients/PatientPicker';
import { invoicePath, personName } from '../components/billing/status';
import {
  Alert, Button, FilterBar, FilterBarItem, Input, PageHeader, Pagination, Select, Skeleton, Table, TableActions, TableBody, TableCard, TableCell, TableEmpty, TableHead, TableHeaderCell,
  TableRow, useToast,
} from '../components/ui';
import { useCurrency } from '../hooks/useCurrency';

const PAGE_SIZE = 20;

/**
 * 022 US3 (contracts/ui.md *Payments*): the payments and refunds of the organisation, newest first — filtered by method,
 * dates and patient. Each row opens its invoice (where the receipt and a refund live). Payments Read.
 */
export default function Payments() {
  const { t, i18n } = useTranslation();
  const units = useCurrency();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { can } = usePermissions();
  const currency = user?.organization?.currency ?? 'SAR';
  const [items, setItems] = useState<paymentsApi.PaymentRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [method, setMethod] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [patient, setPatient] = useState<patientsApi.Patient | null>(null);
  const toast = useToast();
  const [refunding, setRefunding] = useState<{ id: string; invoice_id: string; payment_number: string; refundable: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await paymentsApi.list({
        method: method || undefined,
        from: from || undefined,
        to: to || undefined,
        patient_id: patient?.id,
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
  }, [method, from, to, patient, page, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const filter = <T,>(setter: (v: T) => void) => (v: T) => {
    setter(v);
    setPage(1);
  };

  return (
    <div>
      <PageHeader title={t('payment.title')} icon={<Banknote />} subtitle={t('payment.subtitle', { count: total })} />
      {error && <Alert variant="error" className="mb-ds-4">{error}</Alert>}

      <FilterBar>
        <FilterBarItem>
          <Select
            name="payment-method-filter"
            aria-label={t('invoice.method')}
            value={method}
            onChange={(e) => filter(setMethod)(e.target.value)}
            options={[{ value: '', label: t('payment.all_methods') }, ...paymentsApi.PAYMENT_METHODS.map((m) => ({ value: m, label: t(`payment.method.${m}`) }))]}
          />
        </FilterBarItem>
        <FilterBarItem>
          <Input name="payment-from" type="date" dir="ltr" aria-label={t('invoice.from')} value={from} onChange={(e) => filter(setFrom)(e.target.value)} />
        </FilterBarItem>
        <FilterBarItem>
          <Input name="payment-to" type="date" dir="ltr" aria-label={t('invoice.to')} value={to} onChange={(e) => filter(setTo)(e.target.value)} />
        </FilterBarItem>
      </FilterBar>
      {can('patients', 'read') && (
        <div className="mb-ds-4">
          <PatientPicker value={patient} onChange={filter(setPatient)} label={t('invoice.patient')} onError={(err) => setError(isApiError(err) ? err.message : t('errors.unexpected'))} />
        </div>
      )}

      <TableCard>
        <Table rowOffset={(page - 1) * PAGE_SIZE}>
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('invoice.number')}</TableHeaderCell>
              <TableHeaderCell>{t('invoice.date')}</TableHeaderCell>
              <TableHeaderCell>{t('invoice.patient')}</TableHeaderCell>
              <TableHeaderCell>{t('payment.invoice')}</TableHeaderCell>
              <TableHeaderCell>{t('invoice.method')}</TableHeaderCell>
              <TableHeaderCell>{t('invoice.amount')}</TableHeaderCell>
              <TableHeaderCell>{t('payment.received_by')}</TableHeaderCell>
              <TableHeaderCell>{t('common.actions')}</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {loading && items.length === 0 ? (
              <TableRow>
                <TableCell colSpan={8}><Skeleton /></TableCell>
              </TableRow>
            ) : items.length === 0 ? (
              <TableEmpty message={t('payment.empty')} colSpan={8} icon={<Inbox />} />
            ) : (
              items.map((p) => (
                <TableRow openOnClick key={p.id}>
                  <TableCell><span dir="ltr">{p.payment_number}</span></TableCell>
                  <TableCell><span dir="ltr">{p.payment_date}</span></TableCell>
                  <TableCell>
                    {can('patients', 'read') ? (
                      <Link className="text-primary underline-offset-2 hover:underline" to={`/patients/${p.patient.id}`}>{personName(p.patient, i18n.language)}</Link>
                    ) : (
                      personName(p.patient, i18n.language)
                    )}
                  </TableCell>
                  <TableCell><span dir="ltr">{p.invoice_number ?? '—'}</span></TableCell>
                  <TableCell>{t(`payment.method.${p.payment_method}`)}</TableCell>
                  <TableCell>{p.kind === 'refund' ? `− ${formatMoney(p.amount, currency, i18n.language)}` : formatMoney(p.amount, currency, i18n.language)}</TableCell>
                  <TableCell>{personName(p.received_by_user, i18n.language)}</TableCell>
                  <TableCell>
                    <TableActions>
                      {p.kind === 'payment' && can('payments', 'refund') && Number(paymentsApi.refundableOf(p, units.digits)) > 0 && (
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={t('refund.action_named', { number: p.payment_number })}
                          onClick={() => setRefunding({ id: p.id, invoice_id: p.invoice_id, payment_number: p.payment_number, refundable: paymentsApi.refundableOf(p, units.digits) })}
                        >
                          {t('refund.action')}
                        </Button>
                      )}
                      <Button data-row-details size="sm" variant="ghost" aria-label={t('payment.open_invoice_named', { number: p.invoice_number ?? '' })} onClick={() => navigate(invoicePath(p.invoice_id))}>
                        {t('payment.open_invoice')}
                      </Button>
                    </TableActions>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
        <RefundDialog
          open={!!refunding}
          payment={refunding}
          invoicePath={refunding ? `/billing/invoices/${refunding.invoice_id}` : undefined}
          currency={currency}
          onClose={() => setRefunding(null)}
          onSaved={() => {
            setRefunding(null);
            toast.show({ variant: 'success', message: t('refund.recorded') });
            void load();
          }}
        />
        <Pagination page={page} pageCount={Math.max(1, Math.ceil(total / PAGE_SIZE))} onChange={setPage} />
      </TableCard>
    </div>
  );
}
