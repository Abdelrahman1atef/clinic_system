import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Megaphone } from 'lucide-react';
import * as campaignsApi from '../api/campaigns';
import { isApiError } from '../api/client';
import { CHANNEL_ICONS, channelLabelKey } from '../components/messages/channels';
import CampaignStatusBadge from '../components/campaigns/CampaignStatusBadge';
import { CAMPAIGN_STATUSES, campaignStatusLabelKey, excludedCount, sentCount, type CampaignStatusName } from '../components/campaigns/campaignStatus';
import { useDateTime } from '../components/campaigns/useDateTime';
import {
  Alert, EmptyState, FilterBar, FilterBarItem, PageHeader, Pagination, Select, Skeleton, Table, TableBody, TableCard, TableCell, TableHead, TableHeaderCell,
  TableRow, buttonClassName,
} from '../components/ui';

const TAKE = 25;

/**
 * 024 US5 (contracts/ui.md *Campaigns*; MVP v1.19 §14 rules 15–18, FR-020): the organisation's campaigns, newest first —
 * name (opens it), segment, channel, state, when it was scheduled, started and finished, and its numbers (eligible, sent,
 * failed, excluded) — filtered by state. Segmentation Read (Owner, Admin); campaigns are sent from a saved segment.
 */
export default function Campaigns() {
  const { t } = useTranslation();
  const when = useDateTime();
  const [status, setStatus] = useState<CampaignStatusName | ''>('');
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<{ key: string; data?: campaignsApi.Page<campaignsApi.CampaignSummary>; error?: string } | null>(null);
  const key = `${status}|${page}`;

  useEffect(() => {
    let cancelled = false;
    const at = `${status}|${page}`;
    campaignsApi
      .list({ status: status || undefined, skip: (page - 1) * TAKE, take: TAKE })
      .then((data) => {
        if (!cancelled) setResult({ key: at, data });
      })
      .catch((err: unknown) => {
        if (!cancelled) setResult({ key: at, error: isApiError(err) ? err.message : t('errors.unexpected') });
      });
    return () => {
      cancelled = true;
    };
  }, [status, page, t]);

  const data = result?.data;
  const items = data?.items ?? [];
  const pageCount = data ? Math.max(1, Math.ceil(data.total / TAKE)) : 1;
  const toSegments = (
    <Link to="/marketing/segments" className={buttonClassName({ variant: 'secondary' })}>
      {t('campaigns.list.open_segments')}
    </Link>
  );

  return (
    <div>
      <PageHeader title={t('campaigns.title')} icon={<Megaphone />} subtitle={t('campaigns.subtitle')} actions={toSegments} />

      {result?.error && <Alert variant="error" className="mb-ds-5">{result.error}</Alert>}

      <FilterBar>
        <FilterBarItem>
          <Select
            name="status"
            label={t('campaigns.list.status')}
            value={status}
            onChange={(e) => {
              setStatus(e.target.value as CampaignStatusName | '');
              setPage(1);
            }}
            options={[{ value: '', label: t('campaigns.list.all_statuses') }, ...CAMPAIGN_STATUSES.map((s) => ({ value: s, label: t(campaignStatusLabelKey(s)) }))]}
          />
        </FilterBarItem>
      </FilterBar>

      {!result ? (
        <div className="flex flex-col gap-ds-2">
          <span className="sr-only">{t('common.loading')}</span>
          <Skeleton variant="block" />
        </div>
      ) : items.length === 0 && !status && page === 1 && !result.error ? (
        <EmptyState icon={<Megaphone />} title={t('campaigns.list.empty_title')} description={t('campaigns.list.empty_description')} action={toSegments} />
      ) : (
        <TableCard footer={pageCount > 1 ? <Pagination page={page} pageCount={pageCount} onChange={setPage} /> : undefined}>
          <div aria-busy={result.key !== key || undefined}>
            <Table rowOffset={(page - 1) * TAKE}>
              <TableHead>
                <TableRow>
                  <TableHeaderCell>{t('campaigns.list.name')}</TableHeaderCell>
                  <TableHeaderCell>{t('campaigns.list.segment')}</TableHeaderCell>
                  <TableHeaderCell>{t('messages.channel')}</TableHeaderCell>
                  <TableHeaderCell>{t('campaigns.list.status')}</TableHeaderCell>
                  <TableHeaderCell>{t('campaigns.list.dates')}</TableHeaderCell>
                  <TableHeaderCell align="end">{t('campaigns.list.eligible')}</TableHeaderCell>
                  <TableHeaderCell align="end">{t('campaigns.list.sent')}</TableHeaderCell>
                  <TableHeaderCell align="end">{t('campaigns.list.failed')}</TableHeaderCell>
                  <TableHeaderCell align="end">{t('campaigns.list.excluded')}</TableHeaderCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {items.length === 0 ? (
                  <tr>
                    <TableCell colSpan={9} className="text-center text-text-secondary">{t('campaigns.list.no_results')}</TableCell>
                  </tr>
                ) : (
                  items.map((c) => {
                    const Icon = CHANNEL_ICONS[c.channel];
                    return (
                      <TableRow openOnClick key={c.id} data-testid={`campaign-${c.id}`}>
                        <TableCell>
                          <Link data-row-details to={`/marketing/campaigns/${c.id}`} className="font-semibold text-primary hover:underline">{c.name}</Link>
                        </TableCell>
                        <TableCell className="text-sm">
                          {c.segment.deleted ? t('campaigns.page.segment_deleted', { name: c.segment.name }) : c.segment.name}
                        </TableCell>
                        <TableCell>
                          <span className="inline-flex items-center gap-ds-1 whitespace-nowrap">
                            <Icon className="h-4 w-4 text-text-secondary" aria-hidden="true" />
                            {t(channelLabelKey(c.channel))}
                          </span>
                        </TableCell>
                        <TableCell><CampaignStatusBadge status={c.status} /></TableCell>
                        <TableCell className="whitespace-nowrap text-sm">
                          <div><span className="text-text-secondary">{t('campaigns.page.scheduled_at')}:</span> <span dir="ltr">{when(c.scheduled_at)}</span></div>
                          {c.started_at && <div><span className="text-text-secondary">{t('campaigns.page.started_at')}:</span> <span dir="ltr">{when(c.started_at)}</span></div>}
                          {(c.completed_at ?? c.cancelled_at) && (
                            <div>
                              <span className="text-text-secondary">{t(c.completed_at ? 'campaigns.page.completed_at' : 'campaigns.page.cancelled_at')}:</span>{' '}
                              <span dir="ltr">{when(c.completed_at ?? c.cancelled_at)}</span>
                            </div>
                          )}
                        </TableCell>
                        <TableCell align="end" className="tabular-nums">{c.eligible_count}</TableCell>
                        <TableCell align="end" className="tabular-nums">{sentCount(c)}</TableCell>
                        <TableCell align="end" className="tabular-nums">{c.messages.failed}</TableCell>
                        <TableCell align="end" className="tabular-nums">{excludedCount(c)}</TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>
        </TableCard>
      )}
    </div>
  );
}
