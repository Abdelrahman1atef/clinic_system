import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Card, PageHeader, Skeleton, Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow } from '../ui';
import { usePermissions } from '../../hooks/usePermissions';
import { useConfirm } from '../../hooks/useConfirm';
import * as accounting from '../../api/accounting';

export default function AccountingEvents() {
  const { t } = useTranslation();
  const { can } = usePermissions();
  const { confirm, confirmDialog } = useConfirm();
  const [events, setEvents] = useState<accounting.AccountingEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState<string | null>(null);
  const [error, setError] = useState('');
  const reload = useCallback(async () => {
    try {
      setEvents(await accounting.listAccountingEvents());
      setError('');
    }
    catch (reason) { setError(reason instanceof Error ? reason.message : t('accounting.events.load_error')); }
    finally { setLoading(false); }
  }, [t]);

  useEffect(() => {
    let current = true;
    void accounting.listAccountingEvents().then((items) => {
      if (current) { setEvents(items); setError(''); }
    }).catch((reason) => {
      if (current) setError(reason instanceof Error ? reason.message : t('accounting.events.load_error'));
    }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [t]);

  async function retry(id: string) {
    if (!(await confirm(t('accounting.events.confirm_retry')))) return;
    setWorking(id);
    setError('');
    try {
      await accounting.retryAccountingEvent(id);
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('accounting.events.retry_error'));
    } finally { setWorking(null); }
  }

  return (
    <div className="space-y-4">
      <PageHeader title={t('accounting.events.title')} />
      {confirmDialog}
      {error && <Alert variant="error">{error}</Alert>}
      {loading ? <Skeleton className="h-24" /> : events.length === 0 ? (
        <Card className="p-4"><p>{t('accounting.events.empty')}</p></Card>
      ) : (
        <Card className="overflow-x-auto p-4">
          <Table numbered={false}>
            <TableHead><TableRow>
              <TableHeaderCell>{t('accounting.events.source')}</TableHeaderCell>
              <TableHeaderCell>{t('accounting.events.date')}</TableHeaderCell>
              <TableHeaderCell>{t('accounting.events.status')}</TableHeaderCell>
              <TableHeaderCell>{t('accounting.events.attempts')}</TableHeaderCell>
              <TableHeaderCell>{t('accounting.events.reason')}</TableHeaderCell>
              {can('accounting', 'reconcile') && <TableHeaderCell>{t('accounting.events.action')}</TableHeaderCell>}
            </TableRow></TableHead>
            <TableBody>{events.map((event) => (
              <TableRow key={event.id}>
                <TableCell><span className="font-medium">{event.source_kind} · {event.event_kind}</span><br /><bdi className="text-xs">{event.source_id}</bdi></TableCell>
                <TableCell><bdi>{event.effective_day}</bdi></TableCell>
                <TableCell>{t(`accounting.events.status_${event.status}`)}</TableCell>
                <TableCell>{event.attempt_count}</TableCell>
                <TableCell>{event.last_error_code ? t(`accounting.events.errors.${event.last_error_code}`, { defaultValue: event.last_error_code }) : '—'}</TableCell>
                {can('accounting', 'reconcile') && <TableCell>
                  <Button type="button" disabled={working !== null} onClick={() => void retry(event.id)}>
                    {working === event.id ? t('accounting.events.retrying') : t('accounting.events.retry')}
                  </Button>
                </TableCell>}
              </TableRow>
            ))}</TableBody>
          </Table>
        </Card>
      )}
    </div>
  );
}
