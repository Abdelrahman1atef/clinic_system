import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import * as paymentsApi from '../../api/payments';
import { isApiError } from '../../api/client';
import { useCurrency } from '../../hooks/useCurrency';
import { formatMoney } from '../../utils/money';
import { dateLocale } from '../../utils/date';
import { Alert, Button, Modal, Select, Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow, Textarea } from '../ui';

type Decision = { id: string; action: 'approve' | 'decline' | 'withdraw' };

type Props = { userId: string; canRequest: boolean; canApprove: boolean; onClose: () => void };

export function RefundRequestsDialog(props: Props) {
  if (!props.canRequest && !props.canApprove) return null;
  const permissionKey = [props.userId, props.canRequest, props.canApprove].join(':');
  return <RefundRequestsDialogContent key={permissionKey} {...props} />;
}

function RefundRequestsDialogContent({ userId, canRequest, canApprove, onClose }: Props) {
  const { t, i18n } = useTranslation();
  const { currency } = useCurrency();
  const [mine, setMine] = useState(!canApprove);
  const [version, setVersion] = useState(0);
  const [decision, setDecision] = useState<Decision | null>(null);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [items, setItems] = useState<Awaited<ReturnType<typeof paymentsApi.refundApprovalRequests>> | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!canRequest && !canApprove) return;
    let current = true;
    setItems(null);
    setError(null);
    void paymentsApi.refundApprovalRequests(mine).then((rows) => {
      if (current) setItems(rows);
    }, (failure: unknown) => {
      if (current) setError(isApiError(failure) ? failure.message : t('errors.unexpected'));
    });
    return () => { current = false; };
  }, [mine, version, t, canRequest, canApprove]);

  const choose = (id: string, action: Decision['action']) => {
    setReason('');
    setDecision({ id, action });
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!decision || saving) return;
    setSaving(true);
    setError(null);
    try {
      await paymentsApi.decideRefundRequest(decision.id, decision.action, reason.trim() || undefined);
      setDecision(null);
      setVersion((value) => value + 1);
    } catch (failure) {
      setError(isApiError(failure) ? failure.message : t('errors.unexpected'));
    } finally {
      setSaving(false);
    }
  };

  const requesterName = (row: NonNullable<typeof items>[number]) => {
    const person = row.requester;
    return i18n.language.startsWith('ar') && person.first_name_ar
      ? `${person.first_name_ar} ${person.last_name_ar ?? ''}`.trim()
      : `${person.first_name} ${person.last_name}`.trim();
  };

  return (
    <Modal open title={t('refundApproval.title')} onClose={onClose} size="lg">
      <div className="flex flex-col gap-ds-4">
        {error && <Alert variant="error">{error}</Alert>}
        {canApprove && canRequest && <Select name="refund_queue" label={t('refundApproval.title')} value={mine ? 'mine' : 'all'}
          onChange={(event) => { setMine(event.target.value === 'mine'); setDecision(null); }}
          options={[{ value: 'all', label: t('refundApproval.awaiting') }, { value: 'mine', label: t('refundApproval.mine') }]} />}
        {items?.length ? (
          <Table>
            <TableHead><TableRow>
              <TableHeaderCell>{t('refundApproval.requester')}</TableHeaderCell>
              <TableHeaderCell>{t('invoice.number')}</TableHeaderCell>
              <TableHeaderCell>{t('invoice.amount')}</TableHeaderCell>
              <TableHeaderCell>{t('invoice.reason')}</TableHeaderCell>
              <TableHeaderCell>{t('refundApproval.expires')}</TableHeaderCell>
              <TableHeaderCell>{t('common.actions')}</TableHeaderCell>
            </TableRow></TableHead>
            <TableBody>{items.map((row) => (
              <TableRow key={row.id}>
                <TableCell>{requesterName(row)}</TableCell>
                <TableCell>{row.invoice_id ? (
                  <Link className="text-primary underline" to={`/billing/invoices/${row.invoice_id}`}>
                    {row.invoice?.invoice_number ?? row.invoice_id.slice(0, 8)}
                  </Link>
                ) : '—'}</TableCell>
                <TableCell>{formatMoney(row.payload.amount, currency, i18n.language)}</TableCell>
                <TableCell dir="auto">{row.payload.reason}<span className="block text-xs text-text-secondary">{t(`refund.${row.payload.refund_kind}`)}</span></TableCell>
                <TableCell>{t(`refundApproval.status.${row.status}`)}<span className="block text-xs text-text-secondary">{new Date(row.expires_at).toLocaleString(dateLocale(i18n.language))}</span></TableCell>
                <TableCell>{row.status === 'pending' && (
                  row.requester_id === userId && canRequest
                    ? <Button size="sm" variant="secondary" onClick={() => choose(row.id, 'withdraw')}>{t('refundApproval.withdraw')}</Button>
                    : canApprove && <div className="flex gap-ds-2">
                      <Button size="sm" variant="secondary" onClick={() => choose(row.id, 'approve')}>{t('refundApproval.approve')}</Button>
                      <Button size="sm" variant="secondary" onClick={() => choose(row.id, 'decline')}>{t('refundApproval.decline')}</Button>
                    </div>
                )}</TableCell>
              </TableRow>
            ))}</TableBody>
          </Table>
        ) : items ? <p>{t('refundApproval.empty')}</p> : !error ? <p role="status">{t('common.loading')}</p> : null}
        {decision && <form onSubmit={submit} className="flex flex-col gap-ds-3">
          <Textarea name="refund_decision_reason" label={t('invoice.reason')} value={reason}
            required={decision.action === 'decline'} minLength={decision.action === 'decline' ? 3 : undefined}
            maxLength={500} dir="auto" onChange={(event) => setReason(event.target.value)} />
          <div className="flex justify-end gap-ds-2">
            <Button variant="secondary" onClick={() => setDecision(null)} disabled={saving}>{t('common.cancel')}</Button>
            <Button type="submit" isLoading={saving}>{t(`refundApproval.${decision.action}`)}</Button>
          </div>
        </form>}
      </div>
    </Modal>
  );
}
