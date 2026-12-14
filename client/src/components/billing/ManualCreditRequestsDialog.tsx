import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import * as invoicesApi from '../../api/invoices';
import { isApiError } from '../../api/client';
import { useCurrency } from '../../hooks/useCurrency';
import { formatMoney } from '../../utils/money';
import { dateLocale } from '../../utils/date';
import { Alert, Button, Modal, Select, Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow, Textarea } from '../ui';

type Decision = { id: string; action: invoicesApi.ManualCreditDecision };

type Props = { userId: string; canApprove: boolean; canRequest: boolean; onClose: () => void };

export function ManualCreditRequestsDialog(props: Props) {
  if (!props.canApprove && !props.canRequest) return null;
  const permissionKey = [props.userId, props.canApprove, props.canRequest].join(':');
  return <ManualCreditRequestsDialogContent key={permissionKey} {...props} />;
}

function ManualCreditRequestsDialogContent({ userId, canApprove, canRequest, onClose }: Props) {
  const { t, i18n } = useTranslation();
  const { currency } = useCurrency();
  const [mine, setMine] = useState(!canApprove);
  const [version, setVersion] = useState(0);
  const [items, setItems] = useState<invoicesApi.ManualCreditRequest[] | null>(null);
  const [decision, setDecision] = useState<Decision | null>(null);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!canApprove && !canRequest) return;
    let current = true;
    void invoicesApi.manualCreditApprovalRequests(mine).then((rows) => {
      if (current) {
        setItems(rows);
        setError(null);
      }
    }, (failure: unknown) => {
      if (current) setError(isApiError(failure) ? failure.message : t('errors.unexpected'));
    });
    return () => { current = false; };
  }, [mine, version, t, canApprove, canRequest]);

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
      await invoicesApi.decideManualCreditRequest(decision.id, decision.action, reason.trim() || undefined);
      setDecision(null);
      setVersion((value) => value + 1);
    } catch (failure) {
      setError(isApiError(failure) ? failure.message : t('errors.unexpected'));
    } finally {
      setSaving(false);
    }
  };

  const requesterName = (row: invoicesApi.ManualCreditRequest) => {
    if (row.requester_id === userId) return t('manualCreditApproval.you');
    const person = row.requester;
    if (!person) return row.requester_id.slice(0, 8);
    return i18n.language.startsWith('ar') && person.first_name_ar
      ? `${person.first_name_ar} ${person.last_name_ar ?? ''}`.trim()
      : `${person.first_name} ${person.last_name}`.trim();
  };

  return (
    <Modal open title={t('manualCreditApproval.title')} onClose={onClose} size="lg">
      <div className="flex flex-col gap-ds-4">
        {error && <Alert variant="error">{error}</Alert>}
        {canApprove && canRequest && <Select name="manual_credit_queue" label={t('manualCreditApproval.title')} value={mine ? 'mine' : 'all'}
          onChange={(event) => { setMine(event.target.value === 'mine'); setDecision(null); }}
          options={[{ value: 'all', label: t('manualCreditApproval.awaiting') }, { value: 'mine', label: t('manualCreditApproval.mine') }]} />}
        {items?.length ? (
          <Table>
            <TableHead><TableRow>
              <TableHeaderCell>{t('manualCreditApproval.requester')}</TableHeaderCell>
              <TableHeaderCell>{t('invoice.number')}</TableHeaderCell>
              <TableHeaderCell>{t('invoice.amount')}</TableHeaderCell>
              <TableHeaderCell>{t('invoice.reason')}</TableHeaderCell>
              <TableHeaderCell>{t('manualCreditApproval.expires')}</TableHeaderCell>
              <TableHeaderCell>{t('common.actions')}</TableHeaderCell>
            </TableRow></TableHead>
            <TableBody>{items.map((row) => (
              <TableRow key={row.id}>
                <TableCell>{requesterName(row)}</TableCell>
                <TableCell><Link className="text-primary underline" to={`/billing/invoices/${row.invoice_id}`}>{row.invoice_number ?? row.invoice_id.slice(0, 8)}</Link></TableCell>
                <TableCell>{formatMoney(row.payload.patient_amount ?? '0', currency, i18n.language)} / {formatMoney(row.payload.insurer_amount ?? '0', currency, i18n.language)}</TableCell>
                <TableCell dir="auto">{row.reason}</TableCell>
                <TableCell>{t(`manualCreditApproval.status.${row.status}`)}<span className="block text-xs text-text-secondary">{new Date(row.expires_at).toLocaleString(dateLocale(i18n.language))}</span></TableCell>
                <TableCell>{row.status === 'pending' && (
                  row.requester_id === userId && canRequest
                    ? <Button size="sm" variant="secondary" onClick={() => choose(row.id, 'withdraw')}>{t('manualCreditApproval.withdraw')}</Button>
                    : canApprove && <div className="flex gap-ds-2">
                      <Button size="sm" variant="secondary" onClick={() => choose(row.id, 'approve')}>{t('manualCreditApproval.approve')}</Button>
                      <Button size="sm" variant="secondary" onClick={() => choose(row.id, 'decline')}>{t('manualCreditApproval.decline')}</Button>
                    </div>
                )}</TableCell>
              </TableRow>
            ))}</TableBody>
          </Table>
        ) : items ? <p>{t('manualCreditApproval.empty')}</p> : !error ? <p role="status">{t('common.loading')}</p> : null}
        {decision && <form onSubmit={submit} className="flex flex-col gap-ds-3">
          <Textarea name="manual_credit_decision_reason" label={t('invoice.reason')} value={reason}
            required={decision.action === 'decline'} minLength={decision.action === 'decline' ? 3 : undefined}
            maxLength={500} dir="auto" onChange={(event) => setReason(event.target.value)} />
          <div className="flex justify-end gap-ds-2">
            <Button variant="secondary" onClick={() => setDecision(null)} disabled={saving}>{t('common.cancel')}</Button>
            <Button type="submit" isLoading={saving}>{t(`manualCreditApproval.${decision.action}`)}</Button>
          </div>
        </form>}
      </div>
    </Modal>
  );
}
