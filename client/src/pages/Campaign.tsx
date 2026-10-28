import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Megaphone, XCircle } from 'lucide-react';
import * as campaignsApi from '../api/campaigns';
import * as segmentsApi from '../api/segments';
import { isApiError } from '../api/client';
import { usePermissions } from '../hooks/usePermissions';
import { namePair } from '../utils/names';
import { describeFilter } from '../components/segments/describe';
import { CHANNEL_ICONS, channelLabelKey } from '../components/messages/channels';
import CampaignStatusBadge from '../components/campaigns/CampaignStatusBadge';
import RecipientsTable from '../components/campaigns/RecipientsTable';
import {
  CAMPAIGN_EXCLUSIONS, canCancel, cancelReasonLabelKey, excludedCount, exclusionLabelKey, pendingCount, sentCount,
} from '../components/campaigns/campaignStatus';
import { useDateTime } from '../components/campaigns/useDateTime';
import { Alert, Button, Card, DetailCard, DetailRow, Modal, PageHeader, Skeleton, StatCard, StatsGrid, buttonClassName, useToast } from '../components/ui';
import { useCurrency } from '../hooks/useCurrency';

/** contracts/ui.md: the page reloads every 15 seconds while the campaign is scheduled or sending (I35). */
export const POLL_MS = 15_000;

/**
 * 024 US5 (contracts/ui.md *Campaign*; MVP v1.19 §14 rules 15–18, FR-019–FR-021): one campaign — its state, *Cancel
 * campaign* (Segmentation Write + Messages Send, scheduled or sending, confirmed with how many are not yet sent), the
 * counts (matched, eligible, released, the messages by status, excluded with the reasons), the conditions it copied in
 * words with its segment, the texts as copied per language, and the recipients. While scheduled or sending it reloads every 15 s.
 * The *Campaign finished* notification links here.
 */
export default function Campaign() {
  const { id = '' } = useParams<{ id: string }>();
  const { t, i18n } = useTranslation();
  const units = useCurrency();
  const toast = useToast();
  const when = useDateTime();
  const { can } = usePermissions();
  const canStop = can('segmentation', 'write') && can('messages', 'send');
  const [campaign, setCampaign] = useState<campaignsApi.CampaignSummary | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [branches, setBranches] = useState<segmentsApi.BranchOption[] | undefined>(undefined);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [version, setVersion] = useState(0);

  const load = useCallback(async () => {
    try {
      setCampaign(await campaignsApi.get(id));
      setLoadError(null);
    } catch (err) {
      setLoadError(isApiError(err) ? err.message : t('errors.unexpected'));
    }
  }, [id, t]);

  // Opening the page.
  useEffect(() => {
    let cancelled = false;
    campaignsApi
      .get(id)
      .then((loaded) => {
        if (cancelled) return;
        setCampaign(loaded);
        setLoadError(null);
      })
      .catch((err: unknown) => {
        if (!cancelled) setLoadError(isApiError(err) ? err.message : t('errors.unexpected'));
      });
    return () => {
      cancelled = true;
    };
  }, [id, t]);

  // Polls every 15 s while scheduled or sending (the counts and the recipients); stops when it finishes or the page
  // closes. Scheduled too (browser walk, I35): a *Now* campaign starts at the next runner tick, so the page that opens
  // right after *Send* would otherwise keep showing *Scheduled* and zeros until reloaded by hand.
  const sending = campaign?.status === 'sending';
  const live = sending || campaign?.status === 'scheduled';
  useEffect(() => {
    if (!live) return;
    const timer = window.setInterval(() => {
      void load();
      setVersion((v) => v + 1);
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [live, load]);

  // A branch condition is worded with the branch's name — fetched only when the conditions have one.
  const needsBranches = !!campaign?.filters.conditions.some((c) => c.field === 'branch_id');
  useEffect(() => {
    if (!needsBranches || branches) return;
    let cancelled = false;
    segmentsApi
      .options()
      .then((o) => {
        if (!cancelled) setBranches(o.branches);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [needsBranches, branches]);

  const cancel = async () => {
    setCancelling(true);
    try {
      setCampaign(await campaignsApi.cancel(id));
      setVersion((v) => v + 1);
      toast.show({ variant: 'success', message: t('campaigns.page.cancelled_toast') });
    } catch (err) {
      toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
      void load();
    } finally {
      setCancelling(false);
      setConfirmCancel(false);
    }
  };

  const back = (
    <Link to="/marketing/campaigns" className={buttonClassName({ variant: 'ghost' })}>
      <ArrowLeft className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
      {t('campaigns.page.back')}
    </Link>
  );

  if (!campaign) {
    return (
      <div>
        <PageHeader title={t('campaigns.title')} icon={<Megaphone />} actions={back} />
        {loadError ? (
          <Alert variant="error">{loadError}</Alert>
        ) : (
          <div className="flex flex-col gap-ds-3">
            <span className="sr-only">{t('common.loading')}</span>
            <Skeleton variant="block" />
          </div>
        )}
      </div>
    );
  }

  const person = (p: { name: string; name_ar: string | null }) => namePair(p.name, p.name_ar, i18n.language).primary;
  const Icon = CHANNEL_ICONS[campaign.channel];
  const exclusionHint = CAMPAIGN_EXCLUSIONS.filter((reason) => (campaign.excluded_counts[reason] ?? 0) > 0)
    .map((reason) => t('campaigns.dialog.excluded_reason', { reason: t(exclusionLabelKey(reason)), count: campaign.excluded_counts[reason] }))
    .join(' · ');
  const pending = pendingCount(campaign);
  const stats: { key: string; value: number; hint?: string }[] = [
    { key: 'matched', value: campaign.matched_count },
    { key: 'eligible', value: campaign.eligible_count },
    { key: 'released', value: campaign.released_count },
    { key: 'queued', value: campaign.messages.queued },
    { key: 'sent', value: sentCount(campaign), hint: t('campaigns.page.sent_hint') },
    { key: 'delivered', value: campaign.messages.delivered },
    { key: 'read', value: campaign.messages.read },
    { key: 'failed', value: campaign.messages.failed },
    { key: 'skipped', value: campaign.messages.skipped },
    { key: 'excluded', value: excludedCount(campaign), hint: exclusionHint || undefined },
  ];

  return (
    <div>
      <PageHeader
        title={campaign.name}
        icon={<Megaphone />}
        subtitle={sending ? t('campaigns.page.polling') : undefined}
        actions={
          <>
            {back}
            {canStop && canCancel(campaign.status) && (
              <Button variant="danger" onClick={() => setConfirmCancel(true)}>
                <XCircle className="h-4 w-4" aria-hidden="true" />
                {t('campaigns.page.cancel')}
              </Button>
            )}
          </>
        }
      />

      {loadError && (
        <Alert variant="error" className="mb-ds-5" onDismiss={() => setLoadError(null)}>
          {loadError}
        </Alert>
      )}

      <div className="mb-ds-5 flex flex-wrap items-center gap-ds-3">
        <CampaignStatusBadge status={campaign.status} />
        {campaign.status === 'cancelled' && campaign.cancel_reason && (
          <span className="text-sm text-text-secondary">{t(cancelReasonLabelKey(campaign.cancel_reason))}</span>
        )}
      </div>

      {campaign.status === 'scheduled' && <Alert variant="info" className="mb-ds-5">{t('campaigns.page.scheduled_note')}</Alert>}

      <StatsGrid>
        {stats.map((s) => (
          <StatCard key={s.key} label={t(`campaigns.page.stats.${s.key}`)} value={s.value} hint={s.hint} />
        ))}
      </StatsGrid>

      <div className="mb-ds-6 grid grid-cols-1 gap-ds-5 lg:grid-cols-2">
        <DetailCard title={t('campaigns.page.details')}>
          <DetailRow
            label={t('campaigns.page.segment')}
            value={
              campaign.segment.deleted ? (
                t('campaigns.page.segment_deleted', { name: campaign.segment.name })
              ) : (
                <Link to={`/marketing/segments/${campaign.segment.id}`} className="font-medium text-primary hover:underline">{campaign.segment.name}</Link>
              )
            }
          />
          <DetailRow
            label={t('messages.channel')}
            value={
              <span className="inline-flex items-center gap-ds-1">
                <Icon className="h-4 w-4 text-text-secondary" aria-hidden="true" />
                {t(channelLabelKey(campaign.channel))}
              </span>
            }
          />
          <DetailRow label={t('campaigns.page.conditions')} value={describeFilter(campaign.filters, t, i18n.language, { branches, moneyDigits: units.digits })} full />
          <DetailRow label={t('campaigns.page.scheduled_at')} value={<span dir="ltr">{when(campaign.scheduled_at)}</span>} />
          <DetailRow label={t('campaigns.page.started_at')} value={<span dir="ltr">{when(campaign.started_at)}</span>} />
          {campaign.completed_at && <DetailRow label={t('campaigns.page.completed_at')} value={<span dir="ltr">{when(campaign.completed_at)}</span>} />}
          {campaign.cancelled_at && (
            <DetailRow
              label={t('campaigns.page.cancelled_at')}
              value={
                <span>
                  <span dir="ltr">{when(campaign.cancelled_at)}</span>
                  {campaign.cancelled_by && <> — {person(campaign.cancelled_by)}</>}
                </span>
              }
            />
          )}
          <DetailRow label={t('campaigns.page.created_by')} value={`${person(campaign.created_by)} — ${when(campaign.created_at)}`} />
        </DetailCard>

        <Card title={t('campaigns.page.texts')}>
          <div className="flex flex-col gap-ds-4">
            {campaign.languages.map((lang) => {
              const part = campaign.content[lang];
              if (!part) return null;
              return (
                <section key={lang} aria-labelledby={`campaign-text-${lang}`} className="flex flex-col gap-ds-1">
                  <h3 id={`campaign-text-${lang}`} className="text-md font-semibold text-text">{t(`communication.languages.${lang}`)}</h3>
                  <p className="text-sm text-text-secondary">
                    {part.template_name ? t('campaigns.page.template', { name: part.template_name }) : t('campaigns.page.own_text')}
                  </p>
                  <div dir={lang === 'ar' ? 'rtl' : 'ltr'} lang={lang} className="rounded-md border border-border bg-table-header p-ds-3 text-md text-text" data-testid={`campaign-text-${lang}`}>
                    {part.subject && <p className="font-semibold">{part.subject}</p>}
                    <p className="whitespace-pre-line break-words">{part.body}</p>
                  </div>
                  {part.custom_message && (
                    <p className="text-sm text-text">
                      <span className="font-semibold">{t('campaigns.page.offer')}:</span>{' '}
                      <span dir={lang === 'ar' ? 'rtl' : 'ltr'} className="whitespace-pre-line">{part.custom_message}</span>
                    </p>
                  )}
                </section>
              );
            })}
          </div>
        </Card>
      </div>

      <RecipientsTable campaignId={campaign.id} campaignStatus={campaign.status} refreshKey={version} />

      <Modal
        open={confirmCancel}
        size="sm"
        onClose={() => setConfirmCancel(false)}
        title={t('campaigns.page.cancel_title')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmCancel(false)} disabled={cancelling}>
              {t('campaigns.page.keep')}
            </Button>
            <Button variant="danger" onClick={() => void cancel()} isLoading={cancelling}>
              {t('campaigns.page.cancel')}
            </Button>
          </>
        }
      >
        <p className="text-md text-text-secondary">
          {campaign.status === 'scheduled' ? t('campaigns.page.cancel_scheduled') : t('campaigns.page.cancel_sending', { count: pending })}
        </p>
      </Modal>
    </div>
  );
}
