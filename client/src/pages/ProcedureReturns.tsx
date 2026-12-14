import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Inbox, Undo2 } from 'lucide-react';
import * as returnsApi from '../api/returns';
import { isApiError } from '../api/client';
import { usePermissions } from '../hooks/usePermissions';
import { useCurrency } from '../hooks/useCurrency';
import { dateLocale } from '../utils/date';
import { invoicePath, personName } from '../components/billing/status';
import { ApproveReturnDialog, DeclineReturnDialog, askedText } from '../components/billing/ReturnDecisionDialogs';
import { DiscountRequestsDialog } from '../components/billing/DiscountRequestsDialog';
import { useAuth } from '../context/AuthContext';
import {
  Alert, Badge, Button, FilterBar, FilterBarItem, PageHeader, Pagination, Select, Skeleton, Table, TableActions, TableBody, TableCard, TableCell, TableEmpty, TableHead, TableHeaderCell, TableRow, useToast,
  type BadgeVariant,
} from '../components/ui';

const STATUS_VARIANT: Record<returnsApi.ReturnStatus, BadgeVariant> = {
  requested: 'warning',
  approved: 'success',
  declined: 'danger',
  withdrawn: 'neutral',
  expired: 'neutral',
  invalidated: 'neutral',
};

const COLUMNS = 8;
const PAGE_SIZE = 50;

/**
 * MVP v1.63.8 §12 rule 44: *Return requests* - the approvers' queue (Invoices Update: Owner, Admin, Accountant). Reception and the
 * doctor ask for a billed service to be taken back; here each request is approved (as asked, or less) or declined with a reason. Approving
 * issues the credit note and, for the whole line, cancels the service in the same step. Oldest first while they wait.
 */
export default function ProcedureReturns() {
  const { t, i18n } = useTranslation();
  const units = useCurrency();
  const toast = useToast();
  const { can } = usePermissions();
  const { user } = useAuth();
  const [search, setSearch] = useSearchParams();
  const discountsOpen = can('invoices', 'discount') && search.get('discounts') === '1';
  const setDiscountsOpen = (open: boolean) => setSearch((current) => {
    const next = new URLSearchParams(current);
    if (open) next.set('discounts', '1');
    else next.delete('discounts');
    return next;
  }, { replace: true });
  const [status, setStatus] = useState<returnsApi.ReturnStatus>('requested');
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<returnsApi.ReturnRequest[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  const loadVersion = useRef(0);
  const [approving, setApproving] = useState<returnsApi.ReturnRequest | null>(null);
  const [declining, setDeclining] = useState<returnsApi.ReturnRequest | null>(null);

  const load = useCallback(async () => {
    const version = ++loadVersion.current;
    try {
      const { items: rows, total: count } = await returnsApi.queue({ status, skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE });
      if (version !== loadVersion.current) return;
      setTotal(count);
      const lastPage = Math.max(1, Math.ceil(count / PAGE_SIZE));
      if (page > lastPage) {
        setPage(lastPage);
        return;
      }
      setItems(rows);
      setError(null);
    } catch (err) {
      if (version !== loadVersion.current) return;
      setTotal(null);
      setItems(null);
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    }
  }, [page, status, t]);

  useEffect(() => {
    setItems(null);
    setError(null);
    void load();
    return () => { loadVersion.current += 1; };
  }, [load]);

  const day = (iso: string) => new Date(iso).toLocaleDateString(dateLocale(i18n.language), { dateStyle: 'medium' });

  return (
    <div>
      <PageHeader title={t('procedureReturns.title')} icon={<Undo2 />} subtitle={t('procedureReturns.subtitle')}
        actions={<>
          {status === 'requested' && total !== null && <Badge variant="warning">{t('procedureReturns.pending_count', { count: total })}</Badge>}
          {can('invoices', 'discount') && <Button variant="secondary" onClick={() => setDiscountsOpen(true)}>{t('settlement.discount_requests')}</Button>}
        </>}
      />
      {discountsOpen && user && <DiscountRequestsDialog userId={user.id}
        canApprove={can('invoices', 'update') && can('care_episodes', 'financial_decide')}
        onClose={() => setDiscountsOpen(false)} />}
      {error && (
        <Alert variant="error" className="mb-ds-4">
          {error}
          <Button variant="secondary" size="sm" className="ms-ds-2" onClick={() => void load()}>{t('procedureReturns.retry')}</Button>
        </Alert>
      )}

      <FilterBar>
        <FilterBarItem>
          <Select
            name="return-status-filter"
            aria-label={t('procedureReturns.status_filter')}
            value={status}
            onChange={(e) => {
              setStatus(e.target.value as returnsApi.ReturnStatus);
              setPage(1);
              setTotal(null);
            }}
            options={returnsApi.RETURN_STATUSES.map((s) => ({ value: s, label: t(`procedureReturns.status.${s}`) }))}
          />
        </FilterBarItem>
      </FilterBar>

      <TableCard>
        <Table rowOffset={(page - 1) * PAGE_SIZE}>
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('procedureReturns.col.patient')}</TableHeaderCell>
              <TableHeaderCell>{t('procedureReturns.col.invoice')}</TableHeaderCell>
              <TableHeaderCell>{t('procedureReturns.col.service')}</TableHeaderCell>
              <TableHeaderCell>{t('procedureReturns.col.asked')}</TableHeaderCell>
              <TableHeaderCell>{t('procedureReturns.col.reason')}</TableHeaderCell>
              <TableHeaderCell>{t('procedureReturns.col.requested_by')}</TableHeaderCell>
              <TableHeaderCell>{t('procedureReturns.col.date')}</TableHeaderCell>
              <TableHeaderCell align="end">{status === 'requested' ? t('common.actions') : t('procedureReturns.col.outcome')}</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {!items && !error ? (
              <TableRow>
                <TableCell colSpan={COLUMNS}><Skeleton /></TableCell>
              </TableRow>
            ) : !items ? null : items.length === 0 ? (
              <TableEmpty message={t('procedureReturns.empty')} colSpan={COLUMNS} icon={<Inbox />} />
            ) : (
              items.map((r) => (
                <TableRow openOnClick key={r.id} data-testid="return-request">
                  <TableCell>
                    {can('patients', 'read') ? (
                      <Link className="text-primary underline-offset-2 hover:underline" to={`/patients/${r.invoice.patient.id}`}>{personName(r.invoice.patient, i18n.language)}</Link>
                    ) : (
                      personName(r.invoice.patient, i18n.language)
                    )}
                    <span className="block text-sm text-text-secondary" dir="ltr">{r.invoice.patient.patient_number}</span>
                  </TableCell>
                  <TableCell>
                    <Link data-row-details className="text-primary underline-offset-2 hover:underline" to={invoicePath(r.invoice.id)}><span dir="ltr">{r.invoice.invoice_number ?? '—'}</span></Link>
                  </TableCell>
                  <TableCell>{r.procedure.name}</TableCell>
                  <TableCell>{askedText(r, units.currency, i18n.language, t)}</TableCell>
                  <TableCell className="whitespace-pre-wrap break-words" dir="auto">{r.reason}</TableCell>
                  <TableCell>{r.requested_by ? personName(r.requested_by, i18n.language) : '—'}</TableCell>
                  <TableCell>{day(r.created_at)}{r.status === 'requested' && <span className="block text-xs text-text-secondary">{t('procedureReturns.expires_at')}: {day(r.expires_at)}</span>}</TableCell>
                  <TableCell align="end">
                    {r.status === 'requested' ? (
                      <TableActions>
                        {(!r.care_financial_request || can('care_episodes', 'financial_decide')) ? <>
                          <Button size="sm" variant="ghost" aria-label={t('procedureReturns.approve_named', { service: r.procedure.name })} onClick={() => setApproving(r)}>
                            {t('procedureReturns.approve')}
                          </Button>
                          <Button size="sm" variant="ghost" aria-label={t('procedureReturns.decline_named', { service: r.procedure.name })} onClick={() => setDeclining(r)}>
                            {t('procedureReturns.decline')}
                          </Button>
                        </> : <span className="text-sm text-text-secondary">{t('procedureReturns.finance_decision_required')}</span>}
                      </TableActions>
                    ) : (
                      <span className="flex flex-col items-end gap-ds-1">
                        <Badge variant={STATUS_VARIANT[r.status]}>{t(`procedureReturns.status.${r.status}`)}</Badge>
                        {r.credit_note && <span className="text-sm text-text-secondary" dir="ltr">{r.credit_note.credit_number}</span>}
                        {r.decision_reason && <span className="text-sm text-text-secondary" dir="auto">{r.decision_reason}</span>}
                      </span>
                    )}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </TableCard>

      <Pagination page={page} pageCount={Math.max(1, Math.ceil((total ?? 0) / PAGE_SIZE))} onChange={setPage} />

      <ApproveReturnDialog
        open={!!approving}
        request={approving}
        onClose={() => setApproving(null)}
        onApproved={(result) => {
          setApproving(null);
          toast.show({ variant: 'success', message: t('procedureReturns.approved', { number: result.credit_note.credit_number }) });
          void load();
        }}
      />
      <DeclineReturnDialog
        open={!!declining}
        request={declining}
        onClose={() => setDeclining(null)}
        onDeclined={() => {
          setDeclining(null);
          toast.show({ variant: 'success', message: t('procedureReturns.declined') });
          void load();
        }}
      />
    </div>
  );
}
