import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Users } from 'lucide-react';
import * as campaignsApi from '../../api/campaigns';
import { isApiError } from '../../api/client';
import { namePair } from '../../utils/names';
import { hubPath } from '../patients/hub/hubTabs';
import {
  Alert, Badge, Pagination, SegmentedControl, Skeleton, Table, TableBody, TableCard, TableCell, TableEmpty, TableHead, TableHeaderCell, TableRow,
} from '../ui';
import { STATUS_VARIANTS, reasonOf, statusLabelKey } from '../messages/channels';
import { exclusionLabelKey, recipientStatusLabelKey, type CampaignStatusName, type RecipientStatusName } from './campaignStatus';
import { useDateTime } from './useDateTime';

const TAKE = 25;

/** The filter: every recipient, or one state (*Sent* = released, *Not yet* = pending). */
type View = 'all' | RecipientStatusName;
const VIEWS: readonly View[] = ['all', 'released', 'excluded', 'pending'];

export interface RecipientsTableProps {
  campaignId: string;
  /** The campaign's state: a cancelled campaign's pending recipients are *not sent — cancelled*. */
  campaignStatus: CampaignStatusName;
  /** Bumped by the page to reload the current page (polling while sending). */
  refreshKey?: number;
}

/**
 * 024 US5 (contracts/ui.md `RecipientsTable`; FR-020): a campaign's recipients by patient number, 25 a page, filtered by
 * *All / Sent / Excluded / Not yet* — the patient (to the hub's *Messages* tab), the state (a released recipient shows
 * their message's status), the reason (why excluded, or why the message failed or was skipped) and the time.
 */
export function RecipientsTable({ campaignId, campaignStatus, refreshKey = 0 }: RecipientsTableProps) {
  const { t, i18n } = useTranslation();
  const when = useDateTime();
  const [view, setView] = useState<View>('all');
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<{ key: string; data?: campaignsApi.Page<campaignsApi.RecipientRow>; error?: string } | null>(null);
  const key = `${campaignId}|${view}|${page}|${refreshKey}`;

  useEffect(() => {
    let cancelled = false;
    const at = `${campaignId}|${view}|${page}|${refreshKey}`;
    campaignsApi
      .recipients(campaignId, { status: view === 'all' ? undefined : view, skip: (page - 1) * TAKE, take: TAKE })
      .then((data) => {
        if (!cancelled) setResult({ key: at, data });
      })
      .catch((err: unknown) => {
        if (!cancelled) setResult({ key: at, error: isApiError(err) ? err.message : t('errors.unexpected') });
      });
    return () => {
      cancelled = true;
    };
  }, [campaignId, view, page, refreshKey, t]);

  const viewLabel = (v: View) => t(`campaigns.recipients.views.${v}`);
  const data = result?.data;
  const pageCount = data ? Math.max(1, Math.ceil(data.total / TAKE)) : 1;

  const stateOf = (r: campaignsApi.RecipientRow) => {
    if (r.status === 'released' && r.message) return <Badge variant={STATUS_VARIANTS[r.message.status]}>{t(statusLabelKey(r.message.status))}</Badge>;
    if (r.status === 'pending' && campaignStatus === 'cancelled') return <Badge variant="neutral">{t('campaigns.recipients.not_sent_cancelled')}</Badge>;
    return <Badge variant={r.status === 'excluded' ? 'neutral' : 'info'}>{t(recipientStatusLabelKey(r.status))}</Badge>;
  };

  const reasonText = (r: campaignsApi.RecipientRow) => {
    if (r.exclusion) return t(exclusionLabelKey(r.exclusion));
    const error = r.message?.error_message;
    if (!error) return '—';
    const reason = reasonOf(error);
    if (!reason) return error;
    return reason.detail ? `${t(reason.key)} — ${reason.detail}` : t(reason.key);
  };

  /** The latest thing that happened to the recipient's message (or when it was released). */
  const timeOf = (r: campaignsApi.RecipientRow) =>
    when(r.message?.failed_at ?? r.message?.read_at ?? r.message?.delivered_at ?? r.message?.sent_at ?? r.released_at);

  return (
    <section aria-labelledby="campaign-recipients-title" className="flex flex-col gap-ds-3">
      <div className="flex flex-wrap items-end justify-between gap-ds-3">
        <h2 id="campaign-recipients-title" className="text-h3 text-text">{t('campaigns.recipients.title')}</h2>
        <SegmentedControl<View>
          name="recipients_view"
          aria-label={t('campaigns.recipients.filter')}
          value={view}
          onChange={(v) => {
            setView(v ?? 'all');
            setPage(1);
          }}
          options={VIEWS.map((v) => ({ value: v, label: viewLabel(v) }))}
        />
      </div>
      {result?.error && <Alert variant="error">{result.error}</Alert>}
      {!result ? (
        <div>
          <span className="sr-only">{t('common.loading')}</span>
          <Skeleton variant="block" />
        </div>
      ) : (
        <TableCard footer={pageCount > 1 ? <Pagination page={page} pageCount={pageCount} onChange={setPage} /> : undefined}>
          <div aria-busy={result.key !== key || undefined}>
            <Table rowOffset={(page - 1) * TAKE}>
              <TableHead>
                <TableRow>
                  <TableHeaderCell>{t('campaigns.recipients.patient')}</TableHeaderCell>
                  <TableHeaderCell>{t('campaigns.recipients.state')}</TableHeaderCell>
                  <TableHeaderCell>{t('campaigns.recipients.reason')}</TableHeaderCell>
                  <TableHeaderCell>{t('campaigns.recipients.time')}</TableHeaderCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {!data || data.items.length === 0 ? (
                  <TableEmpty
                    colSpan={4}
                    icon={<Users />}
                    message={campaignStatus === 'scheduled' ? t('campaigns.recipients.empty_scheduled') : t('campaigns.recipients.empty')}
                  />
                ) : (
                  data.items.map((r) => (
                    <TableRow openOnClick key={r.id} data-testid={`recipient-${r.patient.patient_number}`}>
                      <TableCell>
                        <Link data-row-details to={hubPath(r.patient.id, 'messages')} className="font-medium text-primary underline-offset-2 hover:underline">
                          {namePair(r.patient.name, r.patient.name_ar, i18n.language).primary}
                        </Link>
                        <span dir="ltr" className="block text-[12px] tabular-nums text-text-secondary">{r.patient.patient_number}</span>
                      </TableCell>
                      <TableCell>{stateOf(r)}</TableCell>
                      <TableCell className="max-w-[320px] text-sm">{reasonText(r)}</TableCell>
                      <TableCell className="whitespace-nowrap"><span dir="ltr" className="tabular-nums">{timeOf(r)}</span></TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </TableCard>
      )}
    </section>
  );
}

export default RecipientsTable;
