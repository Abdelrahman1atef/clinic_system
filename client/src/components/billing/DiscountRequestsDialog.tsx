import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { decideInvoiceDiscount, invoiceDiscountRequests } from '../../api/billing';
import { isApiError } from '../../api/client';
import { useCurrency } from '../../hooks/useCurrency';
import { formatMoney } from '../../utils/money';
import { dateLocale } from '../../utils/date';
import { Alert, Button, Modal, Pagination, Select, Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow, Textarea } from '../ui';

type Action = Parameters<typeof decideInvoiceDiscount>[1];
const PAGE_SIZE = 25;

export function DiscountRequestsDialog({ userId, canApprove, onClose }: {
  userId: string; canApprove: boolean; onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { currency } = useCurrency();
  const [mine, setMine] = useState(!canApprove);
  const [page, setPage] = useState(1);
  const [version, setVersion] = useState(0);
  const [decision, setDecision] = useState<{ id: string; action: Action } | null>(null);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [data, setData] = useState<Awaited<ReturnType<typeof invoiceDiscountRequests>> | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    setData(null);
    setError(null);
    void invoiceDiscountRequests(mine, (page - 1) * PAGE_SIZE, PAGE_SIZE)
      .then((answer) => {
        if (!current) return;
        const last = Math.max(1, Math.ceil(answer.total / PAGE_SIZE));
        if (page > last) setPage(last);
        else setData(answer);
      }, (failure: unknown) => {
        if (current) setError(isApiError(failure) ? failure.message : t('errors.unexpected'));
      });
    return () => { current = false; };
  }, [mine, page, version, t]);

  const choose = (id: string, action: Action) => {
    setReason('');
    setDecision({ id, action });
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!decision || saving) return;
    setSaving(true);
    setError(null);
    try {
      await decideInvoiceDiscount(decision.id, decision.action, reason.trim() || undefined);
      setDecision(null);
      setVersion((previous) => previous + 1);
    } catch (failure) {
      setError(isApiError(failure) ? failure.message : t('errors.unexpected'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open title={t('settlement.discount_requests')} onClose={onClose} size="lg">
      <div className="flex flex-col gap-ds-4">
        {error && <Alert variant="error">{error}</Alert>}
        {canApprove && <Select name="discount_queue" label={t('settlement.discount_requests')} value={mine ? 'mine' : 'all'}
          onChange={(event) => { setMine(event.target.value === 'mine'); setDecision(null); setPage(1); }}
          options={[{ value: 'all', label: t('settlement.awaiting_approval') }, { value: 'mine', label: t('settlement.my_requests') }]} />}
        {data && data.items.length > 0 ? (
          <>
            <Table rowOffset={(page - 1) * PAGE_SIZE}>
              <TableHead><TableRow>
                <TableHeaderCell>{t('procedureReturns.col.invoice')}</TableHeaderCell>
                <TableHeaderCell>{t('invoice.amount')}</TableHeaderCell>
                <TableHeaderCell>{t('invoice.reason')}</TableHeaderCell>
                <TableHeaderCell>{t('procedureReturns.col.outcome')}</TableHeaderCell>
                <TableHeaderCell>{t('common.actions')}</TableHeaderCell>
              </TableRow></TableHead>
              <TableBody>{data.items.map((row) => (
                <TableRow openOnClick key={row.id}>
                  <TableCell><Link data-row-details className="text-primary underline" to={`/billing/invoices/${row.invoice_id}`}>
                    {row.invoice_number || t('settlement.open_invoice')}
                  </Link></TableCell>
                  <TableCell className="whitespace-nowrap">
                    {formatMoney(row.patient_amount, currency, i18n.language)}
                    <span className="block text-xs text-text-secondary">
                      {t('settlement.discount_type')}: {row.discount_type === 'percentage'
                        ? `${row.discount_value}%` : formatMoney(row.discount_value, currency, i18n.language)}
                    </span>
                  </TableCell>
                  <TableCell dir="auto">
                    {row.reason}
                    {row.disposition && <details className="mt-ds-1 text-xs text-text-secondary">
                      <summary className="cursor-pointer">{t('settlement.disposition')}: {t(`settlement.${row.disposition.kind}`)}</summary>
                      <pre dir="ltr" className="mt-ds-1 whitespace-pre-wrap break-all">{JSON.stringify(row.disposition, null, 2)}</pre>
                    </details>}
                  </TableCell>
                  <TableCell>{t(`procedureReturns.status.${row.status}`)}{row.status === 'requested' && <span className="block text-xs text-text-secondary">{t('procedureReturns.expires_at')}: {new Date(row.expires_at).toLocaleDateString(dateLocale(i18n.language))}</span>}</TableCell>
                  <TableCell>
                    {row.status === 'requested' && (
                      row.requested_by === userId
                        ? <Button size="sm" variant="secondary" onClick={() => choose(row.id, 'withdraw')}>{t('settlement.withdraw')}</Button>
                        : canApprove && (
                          <div className="flex gap-ds-2">
                            <Button size="sm" variant="secondary" onClick={() => choose(row.id, 'approve')}>{t('procedureReturns.approve')}</Button>
                            <Button size="sm" variant="secondary" onClick={() => choose(row.id, 'decline')}>{t('procedureReturns.decline')}</Button>
                          </div>
                        )
                    )}
                  </TableCell>
                </TableRow>
              ))}</TableBody>
            </Table>
            <Pagination page={page} pageCount={Math.ceil(data.total / PAGE_SIZE)} onChange={setPage} />
          </>
        ) : data ? <p>{t('settlement.no_requests')}</p> : !error ? <p role="status">{t('common.loading')}</p> : null}
        {decision && (
          <form onSubmit={submit} className="flex flex-col gap-ds-3">
            <Textarea name="discount_decision_reason" label={t('invoice.reason')} value={reason}
              required={decision.action === 'decline'} minLength={decision.action === 'decline' ? 3 : undefined}
              maxLength={500} dir="auto" onChange={(event) => setReason(event.target.value)} />
            <div className="flex justify-end gap-ds-2">
              <Button variant="secondary" onClick={() => setDecision(null)} disabled={saving}>{t('common.cancel')}</Button>
              <Button type="submit" isLoading={saving}>{t(decision.action === 'withdraw' ? 'settlement.withdraw' : `procedureReturns.${decision.action}`)}</Button>
            </div>
          </form>
        )}
      </div>
    </Modal>
  );
}
