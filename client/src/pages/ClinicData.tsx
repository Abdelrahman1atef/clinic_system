import { useCallback, useEffect, useState } from 'react';
import { Archive, Download, Inbox, TriangleAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import * as lifecycleApi from '../api/lifecycle';
import * as backupApi from '../api/backups';
import { BackupServiceCard } from '../components/BackupServiceCard';
import { PairingCard } from '../components/PairingCard';
import { RestoreCard } from '../components/RestoreCard';
import * as custodyApi from '../api/backup-key';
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
/** T071-02: the backup verdict, shown as a badge. `unknown` is neutral on purpose - a fresh installation has no backup yet, which is not a fault. */
const BACKUP_BADGE: Record<backupApi.BackupHealth, BadgeVariant> = { ok: 'success', late: 'warning', failing: 'danger', unknown: 'neutral' };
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
/** One age formatter for the card and for the recovery-point line: minutes under the hour, hours above it. */
const useAgeText = (): ((seconds: number) => string) => {
  const { t } = useTranslation();
  return (seconds: number): string =>
    seconds < 3600
      ? t('clinic_data.backup_age_minutes', { count: Math.max(1, Math.round(seconds / 60)) })
      : t('clinic_data.backup_age_value', { hours: (seconds / 3600).toFixed(1) });
};

export default function ClinicData() {
  const { t, i18n } = useTranslation();
  const ageText = useAgeText();
  const toast = useToast();
  const { can } = usePermissions();
  const [exports, setExports] = useState<lifecycleApi.TenantExport[] | null>(null);
  const [deletion, setDeletion] = useState<lifecycleApi.DeletionInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [typedSlug, setTypedSlug] = useState('');
  const [keptElsewhere, setKeptElsewhere] = useState(false);
  // T071-02: the last backup and the last failure, from the run record the backup container writes.
  const [backup, setBackup] = useState<backupApi.BackupStatus | null>(null);
  const [backupError, setBackupError] = useState(false);
  // T038-02: custody of the key that opens those backups. Its own request for the same reason as the status: it must never hold up the page.
  const [custody, setCustody] = useState<custodyApi.CustodyView | null>(null);
  const [custodyError, setCustodyError] = useState(false);
  // T092 (#600): the backups a restore may be started from. Its own request and its own deadline, like the status: a card about replacing the clinic's
  // records must never be able to hold up the page it sits on.
  const [restoreOptions, setRestoreOptions] = useState<backupApi.RestoreOptions | null>(null);
  const [restoreError, setRestoreError] = useState(false);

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

  // T071-02 review: the backup status is fetched on its own, never inside `load`. A readout about backups must not be able to delay, let alone
  // stall, the export list or the deletion card - those are what an owner came to this page for. It also carries a deadline (`backupApi`), so a
  // server that never answers ends in the "could not read" state instead of a skeleton that never resolves.
  //
  // T071-02 review (224): a read that fails is retried, on the page's own poll cadence and only while it is failing. Before this, one blip - a restarting API, a
  // timeout - left the card saying "could not be read just now" for the life of the page, and the only way out was a reload. The retry is not a
  // cache: `backups.ts` keeps this route out of the client cache on purpose, because a canceled request looks like a connection failure to that
  // layer and a fallback policy would show a stale status as a fresh one. A healthy page still makes exactly one request, and the loop stops the
  // moment a read succeeds.
  const [backupAttempt, setBackupAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    backupApi.getStatus().then(
      (status) => {
        if (!live) return;
        setBackup(status);
        setBackupError(false);
      },
      () => {
        if (live) setBackupError(true);
      },
    );
    return () => {
      live = false;
    };
  }, [backupAttempt]);

  useEffect(() => {
    let live = true;
    backupApi.getRestoreOptions().then(
      (options) => {
        if (!live) return;
        setRestoreOptions(options);
        setRestoreError(false);
      },
      () => {
        if (live) setRestoreError(true);
      },
    );
    return () => {
      live = false;
    };
  }, [backupAttempt]);

  useEffect(() => {
    if (!backupError) return undefined;
    const timer = window.setInterval(() => {
      if (!document.hidden) setBackupAttempt((attempt) => attempt + 1);
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [backupError]);

  useEffect(() => {
    let live = true;
    custodyApi.getCustody().then(
      (view) => {
        if (!live) return;
        setCustody(view);
        setCustodyError(false);
      },
      () => {
        if (live) setCustodyError(true);
      },
    );
    return () => {
      live = false;
    };
  }, []);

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

          <Card title={t('clinic_data.backup_title')}>
            {backupError ? (
              <Alert variant="warning">{t('clinic_data.backup_unreadable')}</Alert>
            ) : backup === null ? (
              <Skeleton className="h-6 w-40" />
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-ds-2">
                  <Badge variant={BACKUP_BADGE[backup.health]}>{t(`clinic_data.backup_health.${backup.health}`)}</Badge>
                  <p className="text-md text-text-secondary">{t('clinic_data.backup_help')}</p>
                </div>
                {/* T071-02: "no backup has ever run" and "the last one failed" are different situations, and the owner should not have to infer
                    which one they are in from a badge. Each verdict says, in a sentence, what it means for a restore. */}
                <Alert variant={backup.health === 'failing' ? 'error' : backup.health === 'late' ? 'warning' : 'info'} className="mt-ds-3">
                  {t(`clinic_data.backup_notes.${backup.health}`)}
                </Alert>
                <dl className="mt-ds-4 grid gap-ds-2 text-md">
                  <div>
                    <dt className="text-text-secondary">{t('clinic_data.backup_last_success')}</dt>
                    <dd>{backup.last_success ? when(backup.last_success.finished_at) : t('clinic_data.backup_never')}</dd>
                  </div>
                  {backup.last_success && (
                    <div>
                      <dt className="text-text-secondary">{t('clinic_data.backup_age')}</dt>
                      {/* Minutes under the hour: a run that just finished read "0.0 hours ago", which looks like nothing happened. */}
                      <dd>
                        {/* T036-02: with a clock-skewed run the age is not an age - printing "1 minute ago" above a sentence saying the age cannot
                            be trusted is the contradiction the sentence exists to avoid. */}
                        {backup.clock_skew ? t('clinic_data.custody_not_checked') : ageText(backup.last_success.age_seconds)}
                      </dd>
                    </div>
                  )}
                  {backup.last_failure && (
                    <div>
                      <dt className="text-text-secondary">{t('clinic_data.backup_last_failure')}</dt>
                      <dd>
                        {when(backup.last_failure.finished_at)}. {t(`clinic_data.backup_reasons.${backup.last_failure.reason}`, { defaultValue: backup.last_failure.reason })}
                        {backup.last_failure.detail ? ` (${backup.last_failure.detail})` : ''}
                      </dd>
                    </div>
                  )}
                </dl>
                {/* T036-02: the recovery point as a sentence, because "how much would we lose" is the question an owner actually asks. */}
                <p className="mt-ds-4 text-md">
                  {backup.clock_skew
                    ? t('clinic_data.backup_rpo_skew')
                    : backup.rpo_seconds === null
                      ? t('clinic_data.backup_rpo_none')
                      : t(backup.rpo_within_target ? 'clinic_data.backup_rpo_within' : 'clinic_data.backup_rpo_over', { age: ageText(backup.rpo_seconds) })}
                </p>
                {/* T092: the local service's own answer, beside the run rows and never merged with them. `backupAttempt` is bumped after a request so
                    the page reads again on its own cadence rather than assuming the request was applied. */}
                <BackupServiceCard local={backup.local ?? null} onRequested={() => setBackupAttempt((attempt) => attempt + 1)} />
              </>
            )}
          </Card>

          <Card title={t('clinic_data.restore.title')}>
            {restoreError ? (
              <Alert variant="warning">{t('clinic_data.restore.unreadable')}</Alert>
            ) : restoreOptions === null ? (
              <Skeleton className="h-6 w-40" />
            ) : (
              <RestoreCard options={restoreOptions} view={backup?.restore ?? null} onChanged={() => setBackupAttempt((attempt) => attempt + 1)} />
            )}
          </Card>

          <Card title={t('clinic_data.custody_title')}>
            <p className="text-md text-text-secondary">{t('clinic_data.custody_help')}</p>
            {custodyError ? (
              <Alert variant="warning">{t('clinic_data.custody_unreadable')}</Alert>
            ) : custody === null ? (
              <Skeleton className="h-6 w-40" />
            ) : (
              <>
                {/* T038-02: these two headings are the whole design. If any line ever makes them read as one status, the distinction is gone. */}
                <Alert variant={custody.state === 'lost' ? 'error' : custody.state === 'unverified' ? 'warning' : 'success'}>
                  {t(`clinic_data.custody_state.${custody.state}`)}
                </Alert>
                <h3 className="mt-ds-4 text-md font-semibold">{t('clinic_data.custody_proven_title')}</h3>
                <dl className="mt-ds-2 grid gap-ds-2 text-md">
                  <div>
                    <dt className="text-text-secondary">{t('clinic_data.custody_proven_recipient')}</dt>
                    <dd className="break-all">{custody.proven.recipient ?? t('clinic_data.custody_not_said')}</dd>
                  </div>
                  <div>
                    <dt className="text-text-secondary">{t('clinic_data.custody_proven_matches')}</dt>
                    <dd>
                      {custody.proven.recipient_matches_backup_env === null
                        ? t('clinic_data.custody_not_checked')
                        : custody.proven.recipient_matches_backup_env
                          ? t('clinic_data.custody_yes')
                          : t('clinic_data.custody_no')}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-text-secondary">{t('clinic_data.custody_proven_recovery')}</dt>
                    <dd>{custody.proven.recovery_performed_at ? when(custody.proven.recovery_performed_at) : t('clinic_data.custody_never')}</dd>
                  </div>
                </dl>
                <h3 className="mt-ds-4 text-md font-semibold">{t('clinic_data.custody_attested_title')}</h3>
                <dl className="mt-ds-2 grid gap-ds-2 text-md">
                  <div>
                    <dt className="text-text-secondary">{t('clinic_data.custody_attested_second_copy')}</dt>
                    <dd>
                      {custody.attested.second_copy === null
                        ? t('clinic_data.custody_not_said')
                        : custody.attested.second_copy
                          ? t('clinic_data.custody_yes')
                          : t('clinic_data.custody_no')}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-text-secondary">{t('clinic_data.custody_attested_place')}</dt>
                    <dd>{custody.attested.second_copy_place ?? t('clinic_data.custody_not_said')}</dd>
                  </div>
                  <div>
                    <dt className="text-text-secondary">{t('clinic_data.custody_attested_holder_primary')}</dt>
                    <dd>{custody.attested.holder_primary ?? t('clinic_data.custody_not_said')}</dd>
                  </div>
                  <div>
                    <dt className="text-text-secondary">{t('clinic_data.custody_attested_holder_second')}</dt>
                    <dd>{custody.attested.holder_second ?? t('clinic_data.custody_not_said')}</dd>
                  </div>
                  <div>
                    <dt className="text-text-secondary">{t('clinic_data.custody_attested_checked')}</dt>
                    <dd>{custody.attested.checked_at ? when(custody.attested.checked_at) : t('clinic_data.custody_not_said')}</dd>
                  </div>
                </dl>
              </>
            )}
          </Card>

          {/* T029 (079 WP-06, G19): the other machines on this clinic's network. The card and its title are both the Owner's: the routes behind it refuse
              anyone else, and a titled card with nothing under it reads as a screen that failed to load rather than as one this person has no business on. */}
          {can('organization', 'write') ? (
            <Card title={t('clinic_data.pairing_title')}>
              <PairingCard />
            </Card>
          ) : null}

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
