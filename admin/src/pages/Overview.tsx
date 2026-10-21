import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Activity, Building2, CalendarClock, Gauge, Inbox, MessageCircle, Mail, MessageSquare, TriangleAlert, UserPlus } from 'lucide-react';
import { Alert, Badge, PageHeader, Skeleton, StatCard, StatsGrid, Table, TableBody, TableCard, TableCell, TableHead, TableHeaderCell, TableRow } from '@clinic/ui';
import * as tenantsApi from '../api/tenants';
import type { Overview as OverviewData, TenantStatus } from '../api/tenants';
import { isApiError } from '../api/client';

const STATUSES: TenantStatus[] = ['active', 'trialing', 'past_due', 'suspended', 'cancelled', 'deleted'];

/**
 * Overview (contracts/ui.md): clinics by status (each tile opens the filtered list), new clinics in 7 and 30 days,
 * today's messages by channel, the queues and the server errors of the last hour. Counts only.
 */
export default function Overview() {
  const { t, i18n } = useTranslation();
  const [data, setData] = useState<OverviewData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const number = new Intl.NumberFormat(i18n.language);

  useEffect(() => {
    let cancelled = false;
    tenantsApi
      .overview()
      .then((result) => {
        if (!cancelled) setData(result);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }));
      });
    return () => {
      cancelled = true;
    };
  }, [t]);

  if (error) return <Alert variant="error">{error}</Alert>;
  if (!data) return <Skeleton className="h-32 w-full" />;

  return (
    <>
      <PageHeader title={t('overview.title')} />

      <h2 className="mb-ds-3 text-h3 text-text">{t('overview.clinics')}</h2>
      <StatsGrid>
        {STATUSES.map((status) => (
          <Link key={status} to={`/tenants?status=${status}`} className="block rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <StatCard label={t(`statuses.${status}`)} value={number.format(data.by_status[status] ?? 0)} icon={<Building2 />} />
          </Link>
        ))}
        <StatCard label={t('overview.created_7d')} value={number.format(data.created_7d)} icon={<UserPlus />} iconVariant="green" />
        <StatCard label={t('overview.created_30d')} value={number.format(data.created_30d)} icon={<UserPlus />} iconVariant="green" />
        <Link to="/tenants?status=trialing" className="block rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <StatCard label={t('overview.trials_ending')} value={number.format(data.trials_ending ?? 0)} icon={<CalendarClock />} iconVariant={(data.trials_ending ?? 0) > 0 ? 'amber' : 'neutral'} />
        </Link>
      </StatsGrid>

      {data.limits && (
        <>
          <h2 className="mb-ds-3 mt-ds-7 text-h3 text-text">{t('overview.limits')}</h2>
          <StatsGrid>
            <StatCard label={t('overview.limits_near')} value={number.format(data.limits.near)} icon={<Gauge />} iconVariant={data.limits.near > 0 ? 'amber' : 'neutral'} />
            <StatCard label={t('overview.limits_over')} value={number.format(data.limits.over)} icon={<Gauge />} iconVariant={data.limits.over > 0 ? 'amber' : 'neutral'} />
            <StatCard label={t('overview.overrides_ending')} value={number.format(data.overrides_ending ?? 0)} icon={<CalendarClock />} iconVariant="blue" />
          </StatsGrid>
        </>
      )}

      {data.leads && (
        <>
          <h2 className="mb-ds-3 mt-ds-7 text-h3 text-text">{t('overview.leads')}</h2>
          <StatsGrid>
            <Link to="/leads" className="block rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <StatCard label={t('overview.leads_new_7d')} value={number.format(data.leads.new_7d)} icon={<Inbox />} iconVariant="blue" />
            </Link>
            <Link to="/leads" className="block rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <StatCard label={t('overview.leads_due')} value={number.format(data.leads.due_anonymisation)} icon={<CalendarClock />} iconVariant={data.leads.due_anonymisation > 0 ? 'amber' : 'neutral'} />
            </Link>
          </StatsGrid>
        </>
      )}

      <h2 className="mb-ds-3 mt-ds-7 text-h3 text-text">{t('overview.messages_today')}</h2>
      <StatsGrid>
        <StatCard label={t('usage.whatsapp')} value={number.format(data.messages_today.whatsapp)} icon={<MessageCircle />} iconVariant="green" />
        <StatCard label={t('usage.sms')} value={number.format(data.messages_today.sms)} icon={<MessageSquare />} iconVariant="blue" />
        <StatCard label={t('usage.email')} value={number.format(data.messages_today.email)} icon={<Mail />} iconVariant="amber" />
        <StatCard
          label={t('overview.errors_last_hour')}
          value={number.format(data.errors_last_hour)}
          icon={data.errors_last_hour > 0 ? <TriangleAlert /> : <Activity />}
          iconVariant={data.errors_last_hour > 0 ? 'amber' : 'neutral'}
        />
      </StatsGrid>

      <div className="mt-ds-7">
        <TableCard title={t('overview.queues')}>
          <Table>
            <TableHead>
              <TableRow>
                <TableHeaderCell>{t('overview.queue')}</TableHeaderCell>
                <TableHeaderCell align="end">{t('overview.waiting')}</TableHeaderCell>
                <TableHeaderCell align="end">{t('overview.active')}</TableHeaderCell>
                <TableHeaderCell align="end">{t('overview.delayed')}</TableHeaderCell>
                <TableHeaderCell align="end">{t('overview.failed')}</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {Object.entries(data.queues).map(([name, counts]) => (
                <TableRow key={name}>
                  <TableCell>
                    <span dir="ltr" className="font-data">
                      {name}
                    </span>
                  </TableCell>
                  <TableCell align="end">{number.format(counts.waiting)}</TableCell>
                  <TableCell align="end">{number.format(counts.active)}</TableCell>
                  <TableCell align="end">{number.format(counts.delayed)}</TableCell>
                  <TableCell align="end">{counts.failed > 0 ? <Badge variant="danger">{number.format(counts.failed)}</Badge> : number.format(0)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableCard>
      </div>
    </>
  );
}
