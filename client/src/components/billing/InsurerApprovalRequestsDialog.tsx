import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import * as insurerApi from '../../api/insurer-payments';
import { isApiError } from '../../api/client';
import { useCurrency } from '../../hooks/useCurrency';
import { formatMoney } from '../../utils/money';
import { dateLocale } from '../../utils/date';
import { invoicePath } from './status';
import { Alert, Button, Modal, Select, Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow, Textarea } from '../ui';

type Kind = 'allocation' | 'reversal' | 'adjudication';
type Action = 'approve' | 'reject' | 'withdraw';

export function InsurerApprovalRequestsDialog({ userId, canApprove, canRequest, onClose, onChanged }: {
  userId: string;
  canApprove: boolean;
  canRequest: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  if (!canApprove && !canRequest) return null;
  return <InsurerApprovalRequestsDialogContent key={`${userId}:${canApprove}:${canRequest}`} userId={userId}
    canApprove={canApprove} canRequest={canRequest} onClose={onClose} onChanged={onChanged} />;
}

function InsurerApprovalRequestsDialogContent({ userId, canApprove, canRequest, onClose, onChanged }: {
  userId: string;
  canApprove: boolean;
  canRequest: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { currency } = useCurrency();
  const [kind, setKind] = useState<Kind>('allocation');
  const [mine, setMine] = useState(!canApprove);
  const [version, setVersion] = useState(0);
  const [items, setItems] = useState<insurerApi.InsurerApprovalRequest[] | null>(null);
  const [choice, setChoice] = useState<{ id: string; requesterId: string; kind: Kind; action: Action } | null>(null);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    if (!canApprove && !canRequest) return () => { current = false; };
    void insurerApi.insurerApprovalRequests(kind, mine).then((rows) => {
      if (current) setItems(rows);
    }, (failure: unknown) => {
      if (current) setError(isApiError(failure) ? failure.message : t('errors.unexpected'));
    });
    return () => { current = false; };
  }, [kind, mine, version, t, canApprove, canRequest]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!choice || saving) return;
    if ((choice.action === 'withdraw' && (!canRequest || choice.requesterId !== userId))
      || ((choice.action === 'approve' || choice.action === 'reject') && (!canApprove || choice.requesterId === userId))) {
      setChoice(null);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await insurerApi.decideInsurerRequest(choice.kind, choice.id, choice.action, reason.trim() || undefined);
      setChoice(null);
      setItems(null);
      setError(null);
      setVersion((value) => value + 1);
      onChanged();
    } catch (failure) {
      setError(isApiError(failure) ? failure.message : t('errors.unexpected'));
    } finally {
      setSaving(false);
    }
  };

  const money = (value: string) => formatMoney(value, currency, i18n.language);
  return <Modal open title={t('insurerApproval.queueTitle')} onClose={onClose} size="lg">
    <div className="flex flex-col gap-ds-4">
      {error && <Alert variant="error">{error}</Alert>}
      <div className="grid gap-ds-3 sm:grid-cols-2">
        <Select name="insurer_request_kind" label={t('insurerApproval.requestType')} value={kind}
          onChange={(event) => { setKind(event.target.value as Kind); setChoice(null); setItems(null); setError(null); }}
          options={[{ value: 'allocation', label: t('insurerApproval.allocation') }, { value: 'reversal', label: t('insurerApproval.reversal') },
            { value: 'adjudication', label: t('accounting.payer_review.title') }]} />
        {canApprove && canRequest && <Select name="insurer_request_scope" label={t('insurerApproval.queueTitle')} value={mine ? 'mine' : 'all'}
          onChange={(event) => { setMine(event.target.value === 'mine'); setChoice(null); setItems(null); setError(null); }}
          options={[{ value: 'all', label: t('insurerApproval.awaiting') }, { value: 'mine', label: t('insurerApproval.mine') }]} />}
      </div>
      {items?.length ? <Table>
        <TableHead><TableRow>
          <TableHeaderCell>{t('insurerApproval.requester')}</TableHeaderCell>
          <TableHeaderCell>{kind === 'adjudication' ? t('invoice.number') : t('insurerApproval.payment')}</TableHeaderCell>
          <TableHeaderCell>{t('insurerApproval.invoiceAmounts')}</TableHeaderCell>
          <TableHeaderCell>{t('invoice.reason')}</TableHeaderCell>
          <TableHeaderCell>{t('insurerApproval.expires')}</TableHeaderCell>
          <TableHeaderCell>{t('common.actions')}</TableHeaderCell>
        </TableRow></TableHead>
        <TableBody>{items.map((row) => {
          const requester = row.requester_id === userId ? t('manualCreditApproval.you') : row.requester
            ? i18n.language.startsWith('ar') && row.requester.first_name_ar
              ? `${row.requester.first_name_ar} ${row.requester.last_name_ar ?? ''}`.trim()
              : `${row.requester.first_name} ${row.requester.last_name}`.trim()
            : row.requester_id.slice(0, 8);
          return <TableRow key={row.id}>
            <TableCell>{requester}</TableCell>
            <TableCell dir="ltr">{row.payload.insurer_payment_id?.slice(0, 8) ?? (row.payload.invoice_id ? <Link className="text-primary underline" to={invoicePath(row.payload.invoice_id)}>
              {row.payload.invoice_id.slice(0, 8)}</Link> : '—')}</TableCell>
            <TableCell><div className="flex flex-col gap-ds-1">{row.payload.allocations?.map((allocation) => <Link key={`${row.id}-${allocation.invoice_id}`}
              className="text-primary underline" to={invoicePath(allocation.invoice_id)}>
              {allocation.invoice_id.slice(0, 8)} · {money(allocation.amount)}
            </Link>)}{row.payload.adjudication && <span>{t(`accounting.payer_review.decision_${row.payload.adjudication.decision}`)} · {money(row.payload.adjudication.amount)} · {row.payload.adjudication.payer_reason}</span>}</div></TableCell>
            <TableCell dir="auto">{row.reason}</TableCell>
            <TableCell>{t(`insurerApproval.status.${row.status}`)}<span className="block text-xs text-text-secondary">{new Date(row.expires_at).toLocaleString(dateLocale(i18n.language))}</span></TableCell>
            <TableCell>{row.status === 'pending' && (row.requester_id === userId && canRequest
              ? <Button size="sm" variant="secondary" onClick={() => { setReason(''); setChoice({ id: row.id, requesterId: row.requester_id, kind, action: 'withdraw' }); }}>{t('insurerApproval.withdraw')}</Button>
              : canApprove && row.requester_id !== userId && <div className="flex gap-ds-2">
                <Button size="sm" variant="secondary" onClick={() => { setReason(''); setChoice({ id: row.id, requesterId: row.requester_id, kind, action: 'approve' }); }}>{t('insurerApproval.approve')}</Button>
                <Button size="sm" variant="secondary" onClick={() => { setReason(''); setChoice({ id: row.id, requesterId: row.requester_id, kind, action: 'reject' }); }}>{t('insurerApproval.reject')}</Button>
              </div>)}</TableCell>
          </TableRow>;
        })}</TableBody>
      </Table> : items ? <p>{t('insurerApproval.empty')}</p> : !error ? <p role="status">{t('common.loading')}</p> : null}
      {choice && <form onSubmit={submit} className="flex flex-col gap-ds-3">
        <Textarea name="insurer_approval_reason" label={t('invoice.reason')} value={reason} required={choice.action === 'reject'}
          minLength={choice.action === 'reject' ? 3 : undefined} maxLength={500} dir="auto" onChange={(event) => setReason(event.target.value)} />
        <div className="flex justify-end gap-ds-2">
          <Button variant="secondary" onClick={() => setChoice(null)} disabled={saving}>{t('common.cancel')}</Button>
          <Button type="submit" isLoading={saving}>{t(`insurerApproval.${choice.action}`)}</Button>
        </div>
      </form>}
    </div>
  </Modal>;
}
