import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import * as invoicesApi from '../../api/invoices';
import { isApiError } from '../../api/client';
import { dateLocale } from '../../utils/date';
import { Alert, Button, Modal, Select, Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow, Textarea } from '../ui';

type Action = 'approve' | 'decline' | 'withdraw';

export function VisitWaiverRequestsDialog({ userId, canApprove, canRequest, onClose }: {
  userId: string; canApprove: boolean; canRequest: boolean; onClose: () => void;
}) {
  if (!canApprove && !canRequest) return null;
  return <VisitWaiverRequestsDialogContent key={`${userId}:${canApprove}:${canRequest}`} userId={userId}
    canApprove={canApprove} canRequest={canRequest} onClose={onClose} />;
}

function VisitWaiverRequestsDialogContent({ userId, canApprove, canRequest, onClose }: {
  userId: string; canApprove: boolean; canRequest: boolean; onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [mine, setMine] = useState(!canApprove);
  const [version, setVersion] = useState(0);
  const [items, setItems] = useState<invoicesApi.VisitWaiverRequestResult[] | null>(null);
  const [choice, setChoice] = useState<{ id: string; requesterId: string; action: Action } | null>(null);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    void invoicesApi.visitWaiverRequests(mine).then((rows) => {
      if (current) setItems(rows);
    }, (failure: unknown) => {
      if (current) setError(isApiError(failure) ? failure.message : t('errors.unexpected'));
    });
    return () => { current = false; };
  }, [mine, version, t]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!choice || saving) return;
    if ((choice.action === 'withdraw' && (!canRequest || choice.requesterId !== userId))
      || ((choice.action === 'approve' || choice.action === 'decline') && (!canApprove || choice.requesterId === userId))) {
      setChoice(null);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await invoicesApi.decideVisitWaiverRequest(choice.id, choice.action, reason.trim() || undefined);
      setChoice(null);
      setItems(null);
      setError(null);
      setVersion((value) => value + 1);
    } catch (failure) {
      setError(isApiError(failure) ? failure.message : t('errors.unexpected'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open title={t('visitWaiverApproval.title')} onClose={onClose} size="lg">
      <div className="flex flex-col gap-ds-4">
        {error && <Alert variant="error">{error}</Alert>}
        {canApprove && canRequest && <Select name="visit_waiver_queue" label={t('visitWaiverApproval.title')} value={mine ? 'mine' : 'all'}
          onChange={(event) => { setMine(event.target.value === 'mine'); setChoice(null); setItems(null); setError(null); }}
          options={[{ value: 'all', label: t('visitWaiverApproval.awaiting') }, { value: 'mine', label: t('visitWaiverApproval.mine') }]} />}
        {items?.length ? <Table>
          <TableHead><TableRow>
            <TableHeaderCell>{t('visitWaiverApproval.encounter')}</TableHeaderCell>
            <TableHeaderCell>{t('visitWaiverApproval.requester')}</TableHeaderCell>
            <TableHeaderCell>{t('invoice.reason')}</TableHeaderCell>
            <TableHeaderCell>{t('visitWaiverApproval.expires')}</TableHeaderCell>
            <TableHeaderCell>{t('common.actions')}</TableHeaderCell>
          </TableRow></TableHead>
          <TableBody>{items.map((row) => {
            const person = row.requester;
            const requester = row.requester_id === userId ? t('manualCreditApproval.you') : person
              ? i18n.language.startsWith('ar') && person.first_name_ar
                ? `${person.first_name_ar} ${person.last_name_ar ?? ''}`.trim()
                : `${person.first_name} ${person.last_name}`.trim()
              : row.requester_id.slice(0, 8);
            return <TableRow key={row.id}>
              <TableCell dir="ltr">{row.encounter_id.slice(0, 8)}</TableCell>
              <TableCell>{requester}</TableCell>
              <TableCell dir="auto">{row.reason}</TableCell>
              <TableCell><span className="block text-xs text-text-secondary">{new Date(row.expires_at).toLocaleString(dateLocale(i18n.language))}</span></TableCell>
              <TableCell>{row.status === 'pending' && (row.requester_id === userId && canRequest
                ? <Button size="sm" variant="secondary" onClick={() => { setReason(''); setChoice({ id: row.id, requesterId: row.requester_id, action: 'withdraw' }); }}>{t('visitWaiverApproval.withdraw')}</Button>
                : canApprove && row.requester_id !== userId && <div className="flex gap-ds-2">
                  <Button size="sm" variant="secondary" onClick={() => { setReason(''); setChoice({ id: row.id, requesterId: row.requester_id, action: 'approve' }); }}>{t('visitWaiverApproval.approve')}</Button>
                  <Button size="sm" variant="secondary" onClick={() => { setReason(''); setChoice({ id: row.id, requesterId: row.requester_id, action: 'decline' }); }}>{t('visitWaiverApproval.decline')}</Button>
                </div>)}</TableCell>
            </TableRow>;
          })}</TableBody>
        </Table> : items ? <p>{t('visitWaiverApproval.empty')}</p> : !error ? <p role="status">{t('common.loading')}</p> : null}
        {choice && <form onSubmit={submit} className="flex flex-col gap-ds-3">
          <Textarea name="visit_waiver_decision_reason" label={t('invoice.reason')} value={reason} required={choice.action === 'decline'}
            minLength={choice.action === 'decline' ? 3 : undefined} maxLength={500} dir="auto" onChange={(event) => setReason(event.target.value)} />
          <div className="flex justify-end gap-ds-2">
            <Button variant="secondary" onClick={() => setChoice(null)} disabled={saving}>{t('common.cancel')}</Button>
            <Button type="submit" isLoading={saving}>{t(`visitWaiverApproval.${choice.action}`)}</Button>
          </div>
        </form>}
      </div>
    </Modal>
  );
}
