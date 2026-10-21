import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RefreshCw } from 'lucide-react';
import { Alert, Badge, Button, Card, PageHeader, Skeleton, Table, TableBody, TableCard, TableCell, TableEmpty, TableHead, TableHeaderCell, TableRow, useToast } from '@clinic/ui';
import * as api from '../api/operations';
import type { HealthData } from '../api/operations';
import { isApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { dateLocale } from '@clinic/ui/date-locale';
import RestoreDrillsCard from '../components/RestoreDrillsCard';

const PARTS = ['database', 'redis', 'storage'] as const;

/**
 * System health (contracts/ui.md, MVP v1.22 §25 P27): the readiness parts with the failing one named, every background
 * queue's depth with a one-click retry of failed jobs, webhook problems, failed messages per clinic. Counts only.
 */
export default function Health() {
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const [data, setData] = useState<HealthData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [drilling, setDrilling] = useState(false);
  const [drillReference, setDrillReference] = useState<string | null>(null);
  const number = new Intl.NumberFormat(i18n.language);

  const load = useCallback(async () => {
    try {
      setData(await api.health());
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }));
    }
  }, [t]);
  useEffect(() => {
    void load();
  }, [load]);

  const retry = async (queue: string) => {
    setBusy(queue);
    try {
      const result = await api.retryFailed(queue);
      toast.show({ variant: 'success', message: t('health.retried', { count: result.retried }) });
      await load();
    } catch (err) {
      toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }) });
    } finally {
      setBusy(null);
    }
  };

  const runDrill = async () => {
    setDrilling(true);
    try {
      const result = await api.logDrill();
      setDrillReference(result.reference);
    } catch (err) {
      toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }) });
    } finally {
      setDrilling(false);
    }
  };

  const copyDrillReference = async () => {
    if (!drillReference) return;
    await navigator.clipboard.writeText(drillReference);
    toast.show({ variant: 'success', message: t('health.drill_copied') });
  };

  if (error && !data) return <Alert variant="error">{error}</Alert>;
  if (!data) return <Skeleton className="h-32 w-full" />;
  const failing = PARTS.filter((p) => !data.parts[p]);

  return (
    <>
      <PageHeader
        title={t('health.title')}
        subtitle={t('health.checked', { time: new Date(data.checked_at).toLocaleTimeString(dateLocale(i18n.language)) })}
        actions={
          <>
            {can('health:drill') && (
              <Button variant="secondary" isLoading={drilling} onClick={() => void runDrill()}>
                {t('health.drill')}
              </Button>
            )}
            <Button variant="secondary" onClick={() => void load()}>
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              {t('health.refresh')}
            </Button>
          </>
        }
      />
      {error && <Alert variant="error" className="mb-ds-4">{error}</Alert>}
      {drillReference && (
        <Alert variant="success" className="mb-ds-4">
          <span className="me-ds-2">{t('health.drill_ran', { reference: drillReference })}</span>
          <Button size="sm" variant="secondary" onClick={() => void copyDrillReference()}>
            {t('health.drill_copy')}
          </Button>
        </Alert>
      )}
      {failing.length > 0 ? (
        <Alert variant="error" className="mb-ds-5">{t('health.failing', { parts: failing.map((p) => t(`health.parts.${p}`)).join(', ') })}</Alert>
      ) : (
        <Alert variant="success" className="mb-ds-5">{t('health.all_ready')}</Alert>
      )}
      <Card title={t('health.readiness')} className="mb-ds-5">
        <ul className="flex flex-wrap gap-ds-4">
          {PARTS.map((part) => (
            <li key={part} className="inline-flex items-center gap-ds-2" data-testid={`part-${part}`}>
              <span className="text-md text-text">{t(`health.parts.${part}`)}</span>
              <Badge variant={data.parts[part] ? 'success' : 'danger'}>{data.parts[part] ? t('health.ok') : t('health.down')}</Badge>
            </li>
          ))}
          <li className="text-md text-text-secondary">{t('health.errors_hour', { count: number.format(data.errors_last_hour) })}</li>
        </ul>
      </Card>

      <TableCard title={t('health.queues')} className="mb-ds-5">
        <Table>
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('health.queue')}</TableHeaderCell>
              <TableHeaderCell align="end">{t('health.waiting')}</TableHeaderCell>
              <TableHeaderCell align="end">{t('health.active')}</TableHeaderCell>
              <TableHeaderCell align="end">{t('health.delayed')}</TableHeaderCell>
              <TableHeaderCell align="end">{t('health.failed')}</TableHeaderCell>
              <TableHeaderCell>{null}</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {Object.entries(data.queues).map(([name, c]) => (
              <TableRow key={name} data-testid={`queue-${name}`}>
                <TableCell>{t(`health.queue_names.${name}`, { defaultValue: name })}</TableCell>
                <TableCell align="end">{number.format(c.waiting)}</TableCell>
                <TableCell align="end">{number.format(c.active)}</TableCell>
                <TableCell align="end">{number.format(c.delayed)}</TableCell>
                <TableCell align="end">{c.failed > 0 ? <Badge variant="danger">{number.format(c.failed)}</Badge> : number.format(0)}</TableCell>
                <TableCell>
                  {can('queues:retry') && c.failed > 0 && (
                    <Button size="sm" variant="secondary" isLoading={busy === name} onClick={() => void retry(name)}>{t('health.retry')}</Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableCard>

      <TableCard title={t('health.failed_messages')} className="mb-ds-5">
        <Table>
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('staff.clinic')}</TableHeaderCell>
              <TableHeaderCell align="end">{t('health.failed')}</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {data.failed_messages.length === 0 && <TableEmpty colSpan={2} message={t('health.none')} />}
            {data.failed_messages.map((r) => (
              <TableRow key={r.organization_id}>
                <TableCell>{r.name}</TableCell>
                <TableCell align="end">{number.format(r.failed)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableCard>

      <TableCard title={t('health.webhook_errors')}>
        <Table>
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('tenant.when')}</TableHeaderCell>
              <TableHeaderCell>{t('health.reason')}</TableHeaderCell>
              <TableHeaderCell>{t('health.number')}</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {data.webhook_errors.length === 0 && <TableEmpty colSpan={3} message={t('health.none')} />}
            {data.webhook_errors.map((e, i) => (
              <TableRow key={`${e.at}-${i}`}>
                <TableCell className="whitespace-nowrap">{new Date(e.at).toLocaleString(dateLocale(i18n.language))}</TableCell>
                <TableCell>{t(`health.reasons.${e.reason}`, { defaultValue: e.reason })}</TableCell>
                <TableCell>
                  <span dir="ltr">{e.phone_number_id ?? ''}</span>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableCard>

      {/* 034 (§25 L19): the restore drills. */}
      <RestoreDrillsCard />
    </>
  );
}
