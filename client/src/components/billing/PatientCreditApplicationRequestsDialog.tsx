import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import * as invoicesApi from '../../api/invoices';
import { isApiError } from '../../api/client';
import { useCurrency } from '../../hooks/useCurrency';
import { formatMoney } from '../../utils/money';
import { dateLocale } from '../../utils/date';
import { invoicePath } from './status';
import { Alert, Button, Modal, Select, Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow, Textarea } from '../ui';

type Decision = { id: string; action: invoicesApi.PatientCreditApplicationDecision; needsReason: boolean };

type Props = {
  userId: string;
  canRequest: boolean;
  canAuthorize: boolean;
  canApprove: boolean;
  onClose: () => void;
  onChanged: () => void;
};

export function PatientCreditApplicationRequestsDialog(props: Props) {
  const permissionKey = [props.userId, props.canRequest, props.canAuthorize, props.canApprove].join(':');
  return <PatientCreditApplicationRequestsDialogContent key={permissionKey} {...props} />;
}

function PatientCreditApplicationRequestsDialogContent({ userId, canRequest, canAuthorize, canApprove, onClose, onChanged }: Props) {
  const { t, i18n } = useTranslation();
  const { currency } = useCurrency();
  const queues: invoicesApi.PatientCreditApplicationQueue[] = [
    ...(canRequest ? ['mine' as const] : []),
    ...(canAuthorize ? ['target' as const] : []),
    ...(canApprove ? ['finance' as const] : []),
  ];
  const [queue, setQueue] = useState<invoicesApi.PatientCreditApplicationQueue>(queues[0] ?? 'mine');
  const [version, setVersion] = useState(0);
  const [loaded, setLoaded] = useState<{ queue: invoicesApi.PatientCreditApplicationQueue; version: number; items: invoicesApi.PatientCreditApplicationRequest[] } | null>(null);
  const [decision, setDecision] = useState<Decision | null>(null);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [requestError, setRequestError] = useState<{ queue: invoicesApi.PatientCreditApplicationQueue; version: number; message: string } | null>(null);
  const activeQueue = queues.includes(queue) ? queue : queues[0] ?? null;
  const items = loaded?.queue === activeQueue && loaded.version === version ? loaded.items : null;
  const error = requestError?.queue === activeQueue && requestError.version === version ? requestError.message : null;

  useEffect(() => {
    if (!activeQueue) return;
    const requestedQueue = activeQueue;
    const requestedVersion = version;
    let current = true;
    void invoicesApi.patientCreditApplicationRequests(requestedQueue).then((rows) => {
      if (current) setLoaded({ queue: requestedQueue, version: requestedVersion, items: rows });
    }, (failure: unknown) => {
      if (current) setRequestError({ queue: requestedQueue, version: requestedVersion,
        message: isApiError(failure) ? failure.message : t('errors.unexpected') });
    });
    return () => { current = false; };
  }, [activeQueue, queue, version, t]);

  const choose = (row: invoicesApi.PatientCreditApplicationRequest, action: Decision['action'], needsReason = false) => {
    setReason('');
    setDecision({ id: row.id, action, needsReason });
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!decision || saving) return;
    const requiredQueue = decision.action === 'withdraw-application' ? 'mine'
      : decision.action === 'authorize-target' || decision.action === 'decline-target' ? 'target' : 'finance';
    if (!queues.includes(requiredQueue) || activeQueue !== requiredQueue) {
      setDecision(null);
      if (activeQueue) setRequestError({ queue: activeQueue, version, message: t('common.access_denied') });
      return;
    }
    setSaving(true);
    setRequestError(null);
    try {
      await invoicesApi.decidePatientCreditApplication(decision.id, decision.action, reason.trim() || undefined);
      setDecision(null);
      setVersion((value) => value + 1);
      onChanged();
    } catch (failure) {
      if (activeQueue) setRequestError({ queue: activeQueue, version,
        message: isApiError(failure) ? failure.message : t('errors.unexpected') });
    } finally {
      setSaving(false);
    }
  };

  const person = (row: invoicesApi.PatientCreditApplicationRequest) => {
    if (row.requester_id === userId) return t('manualCreditApproval.you');
    if (!row.requester) return row.requester_id.slice(0, 8);
    return i18n.language.startsWith('ar') && row.requester.first_name_ar
      ? `${row.requester.first_name_ar} ${row.requester.last_name_ar ?? ''}`.trim()
      : `${row.requester.first_name} ${row.requester.last_name}`.trim();
  };

  return <Modal open title={t('patientCreditApplication.title')} onClose={onClose} size="lg">
    <div className="flex flex-col gap-ds-4">
      {error && queues.length > 0 && <Alert variant="error">{error}</Alert>}
      {queues.length > 1 && <Select name="patient_credit_application_queue" label={t('patientCreditApplication.queueLabel')} value={activeQueue ?? ''}
        onChange={(event) => { setQueue(event.target.value as invoicesApi.PatientCreditApplicationQueue); setDecision(null); }}
        options={queues.map((value) => ({ value, label: t(`patientCreditApplication.queue.${value}`) }))} />}
      {queues.length === 0 ? <Alert variant="error">{t('common.access_denied')}</Alert> : items?.length ? <Table>
        <TableHead><TableRow>
          <TableHeaderCell>{t('manualCreditApproval.requester')}</TableHeaderCell>
          <TableHeaderCell>{t('patientCreditApplication.source')}</TableHeaderCell>
          <TableHeaderCell>{t('patientCreditApplication.target')}</TableHeaderCell>
          <TableHeaderCell>{t('invoice.amount')}</TableHeaderCell>
          <TableHeaderCell>{t('invoice.reason')}</TableHeaderCell>
          <TableHeaderCell>{t('manualCreditApproval.expires')}</TableHeaderCell>
          <TableHeaderCell>{t('common.actions')}</TableHeaderCell>
        </TableRow></TableHead>
        <TableBody>{items.map((row) => <TableRow key={row.id}>
          <TableCell>{person(row)}</TableCell>
          <TableCell><Link className="text-primary underline" to={invoicePath(row.source_invoice_id)}>{row.source_invoice_number ?? row.source_invoice_id.slice(0, 8)}</Link></TableCell>
          <TableCell><Link className="text-primary underline" to={invoicePath(row.target_invoice_id)}>{row.target_visit_number ?? row.target_invoice_id.slice(0, 8)}</Link></TableCell>
          <TableCell>{formatMoney(row.amount, currency, i18n.language)}</TableCell>
          <TableCell dir="auto">{row.reason}{row.decision_reason && <span className="block text-xs text-text-secondary">{row.decision_reason}</span>}</TableCell>
          <TableCell>{t(`patientCreditApplication.status.${row.status}`)}<span className="block text-xs text-text-secondary">{new Date(row.expires_at).toLocaleString(dateLocale(i18n.language))}</span></TableCell>
          <TableCell>{row.status === 'pending' && (activeQueue === 'mine'
            ? <Button size="sm" variant="secondary" onClick={() => choose(row, 'withdraw-application')}>{t('patientCreditApplication.withdraw')}</Button>
            : activeQueue === 'target'
              ? <div className="flex flex-wrap gap-ds-2">
                <Button size="sm" onClick={() => choose(row, 'authorize-target')}>{t('patientCreditApplication.authorize')}</Button>
                <Button size="sm" variant="secondary" onClick={() => choose(row, 'decline-target', true)}>{t('patientCreditApplication.decline')}</Button>
              </div>
              : row.requester_id !== userId && row.target_authorized_by_id !== userId && <div className="flex flex-wrap gap-ds-2">
                <Button size="sm" onClick={() => choose(row, 'approve-application')}>{t('patientCreditApplication.approve')}</Button>
                <Button size="sm" variant="secondary" onClick={() => choose(row, 'reject-application', true)}>{t('patientCreditApplication.reject')}</Button>
              </div>)}</TableCell>
        </TableRow>)}</TableBody>
      </Table> : items ? <p>{t('patientCreditApplication.empty')}</p> : !error ? <p role="status">{t('common.loading')}</p> : null}
      {decision && queues.includes(decision.action === 'withdraw-application' ? 'mine'
        : decision.action === 'authorize-target' || decision.action === 'decline-target' ? 'target' : 'finance') &&
        activeQueue === (decision.action === 'withdraw-application' ? 'mine'
          : decision.action === 'authorize-target' || decision.action === 'decline-target' ? 'target' : 'finance') &&
        <form onSubmit={submit} className="flex flex-col gap-ds-3">
        {decision.needsReason && <Textarea name="patient_credit_application_decision_reason" label={t('invoice.reason')} value={reason}
          required minLength={3} maxLength={500} dir="auto" onChange={(event) => setReason(event.target.value)} />}
        <div className="flex justify-end gap-ds-2">
          <Button variant="secondary" onClick={() => setDecision(null)} disabled={saving}>{t('common.cancel')}</Button>
          <Button type="submit" isLoading={saving}>{t(`patientCreditApplication.action.${decision.action}`)}</Button>
        </div>
      </form>}
    </div>
  </Modal>;
}
