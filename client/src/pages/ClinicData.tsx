import { useCallback, useEffect, useState } from 'react';
import { Archive, Download, Inbox, TriangleAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import * as lifecycleApi from '../api/lifecycle';
import { navigateExternal } from '../utils/navigateExternal';
import { isApiError } from '../api/client';
import { usePermissions } from '../hooks/usePermissions';
import { dateLocale } from '../utils/date';
import {
  Alert, Badge, Button, Card, Checkbox, Input, PageHeader, ProgressBar, Skeleton, Table, TableBody, TableCard, TableCell, TableEmpty,
  TableHead, TableHeaderCell, TableRow, useToast, type BadgeVariant,
} from '../components/ui';

const STATUS_BADGE: Record<lifecycleApi.ExportStatus, BadgeVariant> = {
  queued: 'neutral',
  preparing: 'info',
  ready: 'success',
  failed: 'danger',
  expired: 'neutral',
};
const COLUMNS = 5;
const POLL_MS = 5000;
/** The download is counted when the server opens the archive: read the deletion facts again shortly after. */
const AFTER_DOWNLOAD_MS = 2000;

const formatSize = (bytes: number | null, language: string): string => {
  if (bytes === null) return '—';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${new Intl.NumberFormat(language === 'ar' ? 'ar-SA' : 'en-GB', { maximumFractionDigits: 1 }).format(value)} ${units[unit]}`;
};

/**
 * 034 (MVP v1.30 §25 L1–L8, US1 and US3): the Owner's *Clinic data* — export everything the clinic stores (prepared in the
 * background, downloaded through a single-use link) and, when the platform has scheduled the deletion of a cancelled
 * clinic, confirm it by typing the address name with a copy of the records in hand, or withdraw the confirmation.
 */
export default function ClinicData() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const { can } = usePermissions();
  const [exports, setExports] = useState<lifecycleApi.TenantExport[] | null>(null);
  const [deletion, setDeletion] = useState<lifecycleApi.DeletionInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [typedSlug, setTypedSlug] = useState('');
  const [keptElsewhere, setKeptElsewhere] = useState(false);

  const load = useCallback(async () => {
    try {
      const [list, del] = await Promise.all([
        lifecycleApi.listExports(),
        can('tenant_data', 'delete_confirm') ? lifecycleApi.getDeletion() : Promise.resolve(null),
      ]);
      setExports(list);
      setDeletion(del);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    }
  }, [can, t]);

  useEffect(() => {
    void load();
  }, [load]);

  // While an export is being prepared, refresh its progress (not while the tab is hidden; a refresh never clears the
  // error of an action the Owner just took).
  const working = exports?.some((e) => e.status === 'queued' || e.status === 'preparing') ?? false;
  useEffect(() => {
    if (!working) return undefined;
    const timer = window.setInterval(() => {
      if (!document.hidden) void load();
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [working, load]);

  const run = async (key: string, action: () => Promise<unknown>, done?: string) => {
    setBusy(key);
    setError(null);
    try {
      await action();
      if (done) toast.show({ variant: 'success', message: done });
      await load();
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setBusy(null);
    }
  };

  const download = (id: string) =>
    run(`download-${id}`, async () => {
      const { url } = await lifecycleApi.downloadLink(id);
      navigateExternal(lifecycleApi.absoluteApiUrl(url));
      // The deletion card then knows a copy was taken (else it would offer "kept elsewhere" for a downloaded copy).
      window.setTimeout(() => void load(), AFTER_DOWNLOAD_MS);
    });

  const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(dateLocale(i18n.language)) : '—');
  // A calendar day (YYYY-MM-DD) read at local midnight — as UTC it would show the day before west of Greenwich.
  const date = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString(dateLocale(i18n.language));
  const open = deletion?.deletion && (deletion.deletion.status === 'scheduled' || deletion.deletion.status === 'confirmed') ? deletion.deletion : null;
  const copyOk = !!deletion && (deletion.export_downloaded || keptElsewhere);

  return (
    <div>
      <PageHeader title={t('clinic_data.title')} icon={<Archive />} subtitle={t('clinic_data.subtitle')} />
      {error && (
        <Alert variant="error" className="mb-ds-4" onDismiss={() => setError(null)}>
          {error}
        </Alert>
      )}
      {!exports ? (
        <Skeleton />
      ) : (
        <div className="flex flex-col gap-ds-6">
          {open && deletion && (
            <Card title={t('clinic_data.deletion_title')}>
              <Alert variant="warning" icon={<TriangleAlert />}>
                {t('clinic_data.deletion_scheduled', { date: date(open.scheduled_for) })}
              </Alert>
              {open.status === 'confirmed' ? (
                <div className="mt-ds-4 flex flex-wrap items-center justify-between gap-ds-3">
                  <p className="text-md text-text">{t('clinic_data.deletion_confirmed_at', { when: when(open.owner_confirmed_at) })}</p>
                  <Button variant="secondary" isLoading={busy === 'withdraw'} onClick={() => void run('withdraw', () => lifecycleApi.withdrawDeletion(), t('clinic_data.withdrawn'))}>
                    {t('clinic_data.withdraw')}
                  </Button>
                </div>
              ) : (
                <form
                  className="mt-ds-4 flex flex-col gap-ds-4"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void run('confirm', () => lifecycleApi.confirmDeletion({ slug: typedSlug.trim(), copy: deletion.export_downloaded ? 'export_downloaded' : 'kept_elsewhere' }), t('clinic_data.confirmed'));
                  }}
                >
                  <p className="text-md text-text-secondary">{t('clinic_data.deletion_help')}</p>
                  <Input name="slug" dir="ltr" label={t('clinic_data.type_slug', { slug: deletion.slug })} value={typedSlug} onChange={(e) => setTypedSlug(e.target.value)} autoComplete="off" />
                  {deletion.export_downloaded ? (
                    <p className="text-sm text-success-text">{t('clinic_data.copy_downloaded')}</p>
                  ) : (
                    <Checkbox name="kept_elsewhere" label={t('clinic_data.kept_elsewhere')} checked={keptElsewhere} onChange={(e) => setKeptElsewhere(e.target.checked)} />
                  )}
                  <div>
                    <Button type="submit" variant="danger" disabled={typedSlug.trim() !== deletion.slug || !copyOk} isLoading={busy === 'confirm'}>
                      {t('clinic_data.confirm_deletion')}
                    </Button>
                  </div>
                </form>
              )}
            </Card>
          )}

          <Card title={t('clinic_data.export_title')}>
            <p className="text-md text-text-secondary">{t('clinic_data.export_help')}</p>
            <div className="mt-ds-4">
              <Button disabled={working} isLoading={busy === 'request'} onClick={() => void run('request', () => lifecycleApi.requestExport(), t('clinic_data.export_queued'))}>
                <Download className="h-4 w-4" aria-hidden="true" />
                {t('clinic_data.export_everything')}
              </Button>
            </div>
          </Card>

          <TableCard title={t('clinic_data.history')}>
            <Table>
              <TableHead>
                <TableRow>
                  <TableHeaderCell>{t('clinic_data.requested')}</TableHeaderCell>
                  <TableHeaderCell>{t('clinic_data.status')}</TableHeaderCell>
                  <TableHeaderCell>{t('clinic_data.size')}</TableHeaderCell>
                  <TableHeaderCell>{t('clinic_data.available_until')}</TableHeaderCell>
                  <TableHeaderCell align="end">{t('common.actions')}</TableHeaderCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {exports.length === 0 ? (
                  <TableEmpty message={t('clinic_data.none')} colSpan={COLUMNS} icon={<Inbox />} />
                ) : (
                  exports.map((e) => (
                    <TableRow key={e.id}>
                      <TableCell>
                        {when(e.created_at)}
                        {e.requested_by === 'platform' && <span className="block text-sm text-text-secondary">{t('clinic_data.by_platform')}</span>}
                      </TableCell>
                      <TableCell>
                        <Badge variant={STATUS_BADGE[e.status]}>{t(`clinic_data.statuses.${e.status}`)}</Badge>
                        {(e.status === 'queued' || e.status === 'preparing') && <ProgressBar className="mt-ds-2" value={e.progress} label={`${e.progress}%`} />}
                      </TableCell>
                      <TableCell>{formatSize(e.size_bytes, i18n.language)}</TableCell>
                      <TableCell>{e.status === 'ready' ? when(e.expires_at) : '—'}</TableCell>
                      <TableCell align="end">
                        {e.status === 'ready' && (
                          <Button size="sm" variant="secondary" isLoading={busy === `download-${e.id}`} onClick={() => void download(e.id)}>
                            <Download className="h-4 w-4" aria-hidden="true" />
                            {t('clinic_data.download')}
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </TableCard>
        </div>
      )}
    </div>
  );
}
