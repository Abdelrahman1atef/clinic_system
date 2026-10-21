import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Inbox, LifeBuoy } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import * as supportApi from '../api/support-access';
import { isApiError } from '../api/client';
import { usePermissions } from '../hooks/usePermissions';
import {
  Alert, Badge, Button, Card, PageHeader, Select, Skeleton, Table, TableActions, TableBody, TableCard, TableCell, TableEmpty, TableHead,
  TableHeaderCell, TableRow, useToast, type BadgeVariant,
} from '../components/ui';
import { dateLocale } from '../utils/date';

const STATUS_BADGE: Record<supportApi.SupportSessionStatus, BadgeVariant> = {
  pending: 'warning',
  active: 'success',
  declined: 'danger',
  expired: 'neutral',
  ended: 'neutral',
};
const COLUMNS = 7;

/**
 * 028 US8 (MVP v1.23 section 25 P46, P51, contracts/ui.md *Support access*): the Owner decides what platform support may do in
 * the clinic - allowed with notice, approval for every session, or off (which ends the active ones at once) - answers the
 * requests waiting for approval, ends a running session, and reads what each session did in the audit log. Support Access
 * Read to see it, Support Access Manage (Owner) to change anything.
 */
export default function SupportAccess() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const { can } = usePermissions();
  const manage = can('support_access', 'manage');
  const [data, setData] = useState<supportApi.SupportAccessPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await supportApi.get());
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  const run = async (key: string, action: () => Promise<unknown>, done: string) => {
    setBusy(key);
    try {
      await action();
      toast.show({ variant: 'success', message: done });
      await load();
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setBusy(null);
    }
  };

  const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(dateLocale(i18n.language)) : '—');

  return (
    <div>
      <PageHeader title={t('support_access.title')} icon={<LifeBuoy />} subtitle={t('support_access.subtitle')} />
      {error && (
        <Alert variant="error" className="mb-ds-4" onDismiss={() => setError(null)}>
          {error}
        </Alert>
      )}
      {!data ? (
        <Skeleton />
      ) : (
        <div className="flex flex-col gap-ds-6">
          <Card title={t('support_access.setting')}>
            <Select
              name="support_access"
              label={t('support_access.setting')}
              value={data.setting}
              disabled={!manage || busy === 'setting'}
              onChange={(e) => {
                const setting = e.target.value as supportApi.SupportAccessSetting;
                void run('setting', () => supportApi.setSetting(setting), t('support_access.saved'));
              }}
              options={supportApi.SUPPORT_ACCESS_SETTINGS.map((value) => ({ value, label: t(`support_access.settings.${value}`) }))}
            />
            <p className="mt-ds-3 text-sm text-text-secondary">{t(`support_access.settings_help.${data.setting}`)}</p>
          </Card>

          <TableCard title={t('support_access.sessions')}>
            <Table>
              <TableHead>
                <TableRow>
                  <TableHeaderCell>{t('support_access.operator')}</TableHeaderCell>
                  <TableHeaderCell>{t('support_access.acting_as')}</TableHeaderCell>
                  <TableHeaderCell>{t('support_access.mode')}</TableHeaderCell>
                  <TableHeaderCell>{t('support_access.ticket')}</TableHeaderCell>
                  <TableHeaderCell>{t('support_access.status')}</TableHeaderCell>
                  <TableHeaderCell>{t('support_access.requested')}</TableHeaderCell>
                  <TableHeaderCell align="end">{t('common.actions')}</TableHeaderCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {data.sessions.length === 0 ? (
                  <TableEmpty message={t('support_access.none')} colSpan={COLUMNS} icon={<Inbox />} />
                ) : (
                  data.sessions.map((s) => (
                    <TableRow key={s.id}>
                      <TableCell>{s.operator.name}</TableCell>
                      <TableCell>{s.target_user.name}</TableCell>
                      <TableCell>{t(`support_session.mode.${s.mode}`)}</TableCell>
                      <TableCell>
                        <span className="font-medium">{s.ticket_reference}</span>
                        <span className="block text-sm text-text-secondary">{s.reason}</span>
                      </TableCell>
                      <TableCell>
                        <Badge variant={STATUS_BADGE[s.status]}>{t(`support_access.statuses.${s.status}`)}</Badge>
                        {s.status === 'active' && <span className="block text-sm text-text-secondary">{t('support_access.until', { time: when(s.expires_at) })}</span>}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-sm text-text-secondary">{when(s.requested_at)}</TableCell>
                      <TableCell align="end">
                        <TableActions>
                          {s.status === 'pending' && manage && (
                            <>
                              <Button size="sm" disabled={busy === s.id} onClick={() => void run(s.id, () => supportApi.approve(s.id), t('support_access.approved'))}>
                                {t('support_access.approve')}
                              </Button>
                              <Button size="sm" variant="secondary" disabled={busy === s.id} onClick={() => void run(s.id, () => supportApi.decline(s.id), t('support_access.declined'))}>
                                {t('support_access.decline')}
                              </Button>
                            </>
                          )}
                          {s.status === 'active' && manage && (
                            <Button size="sm" variant="danger" disabled={busy === s.id} onClick={() => void run(s.id, () => supportApi.end(s.id), t('support_access.ended'))}>
                              {t('support_access.end')}
                            </Button>
                          )}
                          {(s.status === 'active' || s.status === 'ended') && can('audit_logs', 'read') && (
                            <Link className="text-sm font-medium text-primary hover:underline" to={`/admin/audit-logs?support_session=${s.id}`}>
                              {t('support_access.view_activity')}
                            </Link>
                          )}
                        </TableActions>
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
