import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Inbox } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Badge, Button, Table, TableActions, TableBody, TableCard, TableCell, TableEmpty, TableHead, TableHeaderCell, TableRow, useToast, type BadgeVariant } from '@clinic/ui';
import * as supportApi from '../api/support';
import type { SupportSession, SupportSessionStatus } from '../api/support';
import { isApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { dateLocale } from '@clinic/ui/date-locale';

/** A request nobody answers expires after this many minutes (the API sweeps it; this only counts down). */
const PENDING_WINDOW_MINUTES = 30;

const VARIANT: Record<SupportSessionStatus, BadgeVariant> = { pending: 'warning', active: 'success', declined: 'danger', expired: 'secondary', ended: 'secondary' };

function PendingCountdown({ requestedAt }: { requestedAt: string }) {
  const { t } = useTranslation();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const left = Math.ceil((new Date(requestedAt).getTime() + PENDING_WINDOW_MINUTES * 60_000 - now) / 60_000);
  return <span className="block text-sm text-text-secondary">{left > 0 ? t('support.waiting_countdown', { minutes: left }) : t('support.waiting_expiring')}</span>;
}

/**
 * 028 US8 (contracts/ui.md *Support sessions*): the sessions of one clinic or of every clinic - who, as whom, mode, ticket,
 * status and time - with *Open* (the session's own operator, while it is active: a new tab, one click) and *End* (the
 * operator, or a platform owner). No patient data; the reason is shown because it is the operator's own text.
 */
export default function SessionsTable({ sessions, onChanged, showClinic }: { sessions: SupportSession[]; onChanged: () => Promise<unknown>; showClinic: boolean }) {
  const { t, i18n } = useTranslation();
  const { admin } = useAuth();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const columns = showClinic ? 8 : 7;
  const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(dateLocale(i18n.language)) : '—');
  const failed = (err: unknown) => toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }) });

  const open = async (session: SupportSession) => {
    setBusy(session.id);
    try {
      const { url } = await supportApi.open(session.id);
      // The code is single-use and lives 60 seconds: it goes straight into a new tab, never into this page.
      window.open(url, '_blank', 'noopener');
    } catch (err) {
      failed(err);
    } finally {
      setBusy(null);
    }
  };

  const end = async (session: SupportSession) => {
    setBusy(session.id);
    try {
      await supportApi.end(session.id);
      toast.show({ variant: 'success', message: t('support.ended') });
      await onChanged();
    } catch (err) {
      failed(err);
    } finally {
      setBusy(null);
    }
  };

  return (
    <TableCard title={t('support.sessions')}>
      <Table>
        <TableHead>
          <TableRow>
            {showClinic && <TableHeaderCell>{t('support.clinic')}</TableHeaderCell>}
            <TableHeaderCell>{t('support.operator')}</TableHeaderCell>
            <TableHeaderCell>{t('support.acting_as')}</TableHeaderCell>
            <TableHeaderCell>{t('support.mode')}</TableHeaderCell>
            <TableHeaderCell>{t('support.ticket')}</TableHeaderCell>
            <TableHeaderCell>{t('support.status')}</TableHeaderCell>
            <TableHeaderCell>{t('support.until')}</TableHeaderCell>
            <TableHeaderCell align="end">{t('support.actions')}</TableHeaderCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {sessions.length === 0 && <TableEmpty colSpan={columns} message={t('support.none')} icon={<Inbox />} />}
          {sessions.map((session) => {
            const own = session.operator.id === admin?.id;
            const mayEnd = session.status === 'active' && (own || admin?.role === 'platform_owner');
            return (
              <TableRow key={session.id}>
                {showClinic && (
                  <TableCell>
                    <Link className="font-medium text-primary hover:underline" to={`/tenants/${session.organization.id}?tab=support`}>
                      {i18n.language === 'ar' && session.organization.name_ar ? session.organization.name_ar : session.organization.name}
                    </Link>
                  </TableCell>
                )}
                <TableCell>{session.operator.name}</TableCell>
                <TableCell>{session.target_user.name}</TableCell>
                <TableCell>{t(`support.modes.${session.mode}`)}</TableCell>
                <TableCell>
                  <span className="font-medium">{session.ticket_reference}</span>
                  <span className="block text-sm text-text-secondary">{session.reason}</span>
                </TableCell>
                <TableCell>
                  <Badge variant={VARIANT[session.status]}>{t(`support.statuses.${session.status}`)}</Badge>
                  {session.status === 'pending' && (
                    <>
                      <span className="block text-sm text-text-secondary">{t('support.waiting_owner')}</span>
                      <PendingCountdown requestedAt={session.requested_at} />
                    </>
                  )}
                </TableCell>
                <TableCell className="whitespace-nowrap text-sm text-text-secondary">{when(session.expires_at)}</TableCell>
                <TableCell align="end">
                  <TableActions>
                    {session.status === 'active' && own && (
                      <Button size="sm" disabled={busy === session.id} onClick={() => void open(session)}>
                        {t('support.open')}
                      </Button>
                    )}
                    {mayEnd && (
                      <Button size="sm" variant="danger" disabled={busy === session.id} onClick={() => void end(session)}>
                        {t('support.end')}
                      </Button>
                    )}
                  </TableActions>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </TableCard>
  );
}
