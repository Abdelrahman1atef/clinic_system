import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Alert, Badge, Button, Card, DetailRow, Input, Skeleton, Table, TableBody, TableCard, TableCell, TableEmpty, TableHead,
  TableHeaderCell, TableRow, useToast, type BadgeVariant,
} from '@clinic/ui';
import { dateLocale } from '@clinic/ui/date-locale';
import * as lifecycleApi from '../../api/lifecycle';
import type { TenantData } from '../../api/lifecycle';
import { isApiError } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import BillingDialog from '../billing/BillingDialog';

const EXPORT_BADGE: Record<lifecycleApi.ExportStatus, BadgeVariant> = { queued: 'neutral', preparing: 'info', ready: 'success', failed: 'danger', expired: 'neutral' };
const DELETION_BADGE: Record<lifecycleApi.DeletionStatus, BadgeVariant> = { scheduled: 'warning', confirmed: 'danger', running: 'danger', completed: 'neutral', cancelled: 'neutral' };
const DOMAIN_BADGE: Record<lifecycleApi.DomainStatus, BadgeVariant> = { pending: 'warning', active: 'success', disabled: 'neutral' };

type Dialog = { kind: 'export' } | { kind: 'schedule' } | { kind: 'cancel' } | { kind: 'domain'; domain: lifecycleApi.TenantDomainRow };

/**
 * 034 (MVP v1.30 §25 L2, L5–L8, L11, L17): a clinic's *Data* tab — whole-clinic exports (never downloadable here: the
 * clinic's Owners get the link), the deletion of a cancelled clinic (scheduled after the retention period, confirmed by
 * an Owner in the clinic app, cancellable until it runs) with its history, custom domains, and open data requests by
 * count only. Every write asks for a reason and a fresh code.
 */
export default function DataTab({ tenantId }: { tenantId: string }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const { can } = useAuth();
  const [data, setData] = useState<TenantData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [day, setDay] = useState('');

  const load = useCallback(
    () =>
      lifecycleApi
        .tenantData(tenantId)
        .then((next) => {
          setData(next);
          setError(null);
        })
        .catch((err: unknown) => setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }))),
    [tenantId, t]
  );

  useEffect(() => {
    void load();
  }, [load]);

  const locale = dateLocale(i18n.language);
  const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(locale) : '—');
  const date = (iso: string | null) => (iso ? new Date(iso.length === 10 ? `${iso}T00:00:00` : iso).toLocaleDateString(locale) : '—');
  const earliest = data?.retention_ends_at ? data.retention_ends_at.slice(0, 10) : '';

  const done = async (message: string) => {
    toast.show({ variant: 'success', message });
    await load();
  };

  if (error && !data) return <Alert variant="error">{error}</Alert>;
  if (!data) return <Skeleton />;

  const open = data.deletion;
  return (
    <div className="space-y-ds-5">
      {error && <Alert variant="error">{error}</Alert>}
      {data.status === 'deleted' && <Alert variant="warning">{t('data_tab.deleted', { when: when(data.deleted_at) })}</Alert>}

      <Card
        title={t('data_tab.deletion_title')}
        actions={
          can('tenants:delete') && (
            <div className="flex gap-ds-2">
              {data.can_schedule_deletion && (
                <Button size="sm" variant="danger" onClick={() => { setDay(earliest); setDialog({ kind: 'schedule' }); }}>
                  {t('data_tab.schedule')}
                </Button>
              )}
              {open && open.status !== 'running' && (
                <Button size="sm" variant="secondary" onClick={() => setDialog({ kind: 'cancel' })}>
                  {t('data_tab.cancel_deletion')}
                </Button>
              )}
            </div>
          )
        }
      >
        {open ? (
          <dl className="grid grid-cols-1 gap-ds-4 md:grid-cols-2">
            <DetailRow label={t('data_tab.status')} value={<Badge variant={DELETION_BADGE[open.status]}>{t(`data_tab.deletion_statuses.${open.status}`)}</Badge>} />
            <DetailRow label={t('data_tab.scheduled_for')} value={date(open.scheduled_for)} />
            <DetailRow
              label={t('data_tab.owner_confirmation')}
              value={open.owner_confirmed_at ? t('data_tab.confirmed_on', { when: when(open.owner_confirmed_at), copy: t(`data_tab.copies.${open.owner_copy ?? 'kept_elsewhere'}`) }) : t('data_tab.not_confirmed')}
            />
            <DetailRow label={t('data_tab.reason')} value={open.scheduled_reason} />
            {open.step && <DetailRow label={t('data_tab.step')} value={open.step} />}
          </dl>
        ) : (
          <p className="text-md text-text-secondary">
            {data.status === 'cancelled'
              ? t('data_tab.can_schedule', { date: date(data.retention_ends_at) })
              : data.status === 'deleted'
                ? t('data_tab.deleted_short')
                : t('data_tab.only_cancelled')}
          </p>
        )}
        {data.deletion_history.filter((d) => d.id !== open?.id).length > 0 && (
          <ul className="mt-ds-4 space-y-ds-1 text-sm text-text-secondary">
            {data.deletion_history
              .filter((d) => d.id !== open?.id)
              .map((d) => (
                <li key={d.id}>
                  {t(`data_tab.deletion_statuses.${d.status}`)} · {date(d.scheduled_for)}
                  {d.cancelled_reason ? ` · ${d.cancelled_reason === 'reactivated' ? t('data_tab.reactivated') : d.cancelled_reason}` : ''}
                  {d.result_counts && d.status === 'completed' ? ` · ${t('data_tab.removed_rows', { count: Object.entries(d.result_counts).filter(([k]) => /^[A-Z]/.test(k)).reduce((sum, [, n]) => sum + n, 0) })}` : ''}
                </li>
              ))}
          </ul>
        )}
      </Card>

      <TableCard
        title={t('data_tab.exports_title')}
        actions={
          can('tenants:data_export') && data.status !== 'deleted' && (
            <Button size="sm" onClick={() => setDialog({ kind: 'export' })}>
              {t('data_tab.export')}
            </Button>
          )
        }
      >
        <Table>
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('data_tab.requested')}</TableHeaderCell>
              <TableHeaderCell>{t('data_tab.by')}</TableHeaderCell>
              <TableHeaderCell>{t('data_tab.status')}</TableHeaderCell>
              <TableHeaderCell>{t('data_tab.downloads')}</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {data.exports.length === 0 ? (
              <TableEmpty colSpan={4} message={t('data_tab.no_exports')} />
            ) : (
              data.exports.map((e) => (
                <TableRow key={e.id}>
                  <TableCell>{when(e.created_at)}</TableCell>
                  <TableCell>{t(`data_tab.by_${e.requested_by}`)}</TableCell>
                  <TableCell>
                    <Badge variant={EXPORT_BADGE[e.status]}>{t(`data_tab.export_statuses.${e.status}`)}</Badge>
                  </TableCell>
                  <TableCell>{e.download_count}</TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </TableCard>

      <TableCard title={t('data_tab.domains_title')}>
        <Table>
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('data_tab.domain')}</TableHeaderCell>
              <TableHeaderCell>{t('data_tab.status')}</TableHeaderCell>
              <TableHeaderCell>{t('data_tab.last_checked')}</TableHeaderCell>
              <TableHeaderCell>
                <span className="sr-only">{t('common.actions')}</span>
              </TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {data.domains.length === 0 ? (
              <TableEmpty colSpan={4} message={t('data_tab.no_domains')} />
            ) : (
              data.domains.map((d) => (
                <TableRow key={d.id}>
                  <TableCell>
                    <span dir="ltr">{d.host}</span>
                  </TableCell>
                  <TableCell>
                    <Badge variant={DOMAIN_BADGE[d.status]}>{t(`data_tab.domain_statuses.${d.status}`)}</Badge>
                  </TableCell>
                  <TableCell>{when(d.last_checked_at)}</TableCell>
                  <TableCell>
                    {can('tenants:domains') && d.status !== 'disabled' && (
                      <div className="flex justify-end">
                        <Button size="sm" variant="ghost" onClick={() => setDialog({ kind: 'domain', domain: d })}>
                          {t('data_tab.disable_domain')}
                        </Button>
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </TableCard>

      <Card title={t('data_tab.requests_title')}>
        <p className="text-md text-text">{t('data_tab.requests', { open: data.data_requests.open, overdue: data.data_requests.overdue })}</p>
      </Card>

      <BillingDialog
        open={dialog?.kind === 'export'}
        title={t('data_tab.export')}
        explain={t('data_tab.export_explain')}
        confirmLabel={t('data_tab.export')}
        onClose={() => setDialog(null)}
        onConfirm={async (reason) => {
          await lifecycleApi.requestExport(tenantId, reason);
          await done(t('data_tab.export_queued'));
        }}
      />
      <BillingDialog
        open={dialog?.kind === 'schedule'}
        title={t('data_tab.schedule')}
        explain={t('data_tab.schedule_explain')}
        confirmLabel={t('data_tab.schedule')}
        danger
        valid={!!day && day >= earliest}
        onClose={() => setDialog(null)}
        onConfirm={async (reason) => {
          await lifecycleApi.scheduleDeletion(tenantId, { scheduled_for: day, reason });
          await done(t('data_tab.scheduled'));
        }}
      >
        <Input type="date" name="scheduled_for" label={t('data_tab.scheduled_for')} min={earliest} value={day} hint={t('data_tab.earliest', { date: date(earliest) })} onChange={(e) => setDay(e.target.value)} />
      </BillingDialog>
      <BillingDialog
        open={dialog?.kind === 'cancel'}
        title={t('data_tab.cancel_deletion')}
        explain={t('data_tab.cancel_explain')}
        confirmLabel={t('data_tab.cancel_deletion')}
        onClose={() => setDialog(null)}
        onConfirm={async (reason) => {
          await lifecycleApi.cancelDeletion(tenantId, reason);
          await done(t('data_tab.cancelled'));
        }}
      />
      <BillingDialog
        open={dialog?.kind === 'domain'}
        title={t('data_tab.disable_domain')}
        explain={dialog?.kind === 'domain' ? t('data_tab.disable_explain', { host: dialog.domain.host }) : ''}
        confirmLabel={t('data_tab.disable_domain')}
        danger
        onClose={() => setDialog(null)}
        onConfirm={async (reason) => {
          if (dialog?.kind !== 'domain') return;
          await lifecycleApi.disableDomain(tenantId, dialog.domain.id, reason);
          await done(t('data_tab.domain_disabled'));
        }}
      />
    </div>
  );
}
