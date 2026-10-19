import { useTranslation } from 'react-i18next';
import { Alert, Badge, Button, Card } from '../ui';
import type { SubscriptionOverview } from '../../api/subscription';
import { formatMoney } from '../../utils/money';
import { STATUS_BADGE, dateOf, planName } from './status';

interface StatusCardProps {
  data: SubscriptionOverview;
  busy: boolean;
  onPay: () => void;
  onChange: () => void;
  onCancel: () => void;
  onResume: () => void;
  onUnschedule: () => void;
}

/**
 * 032 (MVP v1.27 §25 rules B8–B14, contracts/ui.md *Subscription*): where the clinic stands — plan, cycle, the next
 * charge, a scheduled change or cancellation, and, when a payment failed, the retry and grace dates with *Pay now*.
 */
export default function StatusCard({ data, busy, onPay, onChange, onCancel, onResume, onUnschedule }: StatusCardProps) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const sub = data.subscription;
  const money = (v: string) => formatMoney(v, 'SAR', lang);

  if (!sub || sub.status === 'incomplete') {
    const days = data.organization.trial_days_left;
    return (
      <Card title={t('subscription.status_title')}>
        <p className="text-md text-text">
          {data.organization.status === 'trialing' && days !== null ? t('subscription.trialing', { count: days }) : t('subscription.none')}
        </p>
        <p className="mt-ds-1 text-sm text-text-secondary">{t('subscription.choose_below')}</p>
      </Card>
    );
  }

  const owing = sub.status === 'past_due' || sub.status === 'unpaid';
  return (
    <Card
      title={t('subscription.status_title')}
      actions={<Badge variant={STATUS_BADGE[sub.status]}>{t(`subscription.status.${sub.status}`)}</Badge>}
    >
      <div className="flex flex-col gap-ds-3">
        <p className="text-lg font-semibold text-text">
          {planName(sub.plan, lang)} · {t(`subscription.cycle.${sub.cycle}`)}
        </p>
        {owing && (
          <Alert variant={sub.status === 'unpaid' ? 'error' : 'warning'}>
            <p>
              {sub.status === 'unpaid'
                ? t('subscription.unpaid_line')
                : sub.hard_declined
                  ? t('subscription.hard_declined_line', { date: dateOf(sub.grace_ends_at, lang) })
                  : sub.next_retry_at
                    ? t('subscription.past_due_line', { retry: dateOf(sub.next_retry_at, lang), date: dateOf(sub.grace_ends_at, lang) })
                    : t('subscription.past_due_final', { date: dateOf(sub.grace_ends_at, lang) })}
            </p>
            {data.open_invoice && (
              <Button className="mt-ds-2" size="sm" onClick={onPay} isLoading={busy}>
                {t('subscription.pay_now', { amount: money(data.open_invoice.total) })}
              </Button>
            )}
          </Alert>
        )}
        {sub.status === 'active' && (
          <dl className="grid grid-cols-1 gap-ds-2 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-text-secondary">{sub.cancel_at_period_end ? t('subscription.ends_on') : t('subscription.renews_on')}</dt>
              <dd className="font-medium text-text">{dateOf(sub.current_period_end, lang)}</dd>
            </div>
            {!sub.cancel_at_period_end && sub.next_amount && (
              <div>
                <dt className="text-text-secondary">{t('subscription.next_charge')}</dt>
                <dd className="font-medium text-text">{t('subscription.amount_with_vat', { total: money(sub.next_amount.total), vat: money(sub.next_amount.vat) })}</dd>
              </div>
            )}
          </dl>
        )}
        {sub.scheduled_change && (
          <Alert variant="info">
            <p>
              {t('subscription.scheduled_line', {
                plan: planName(sub.scheduled_change.plan, lang),
                cycle: t(`subscription.cycle.${sub.scheduled_change.cycle}`),
                date: dateOf(sub.scheduled_change.effective_at, lang),
              })}
            </p>
            <Button className="mt-ds-2" size="sm" variant="secondary" onClick={onUnschedule} isLoading={busy}>
              {t('subscription.keep_current')}
            </Button>
          </Alert>
        )}
        {sub.status === 'active' && (
          <div className="flex flex-wrap gap-ds-2">
            {sub.method === 'card' && !sub.cancel_at_period_end && (
              <Button size="sm" onClick={onChange} disabled={busy}>
                {t('subscription.change_plan')}
              </Button>
            )}
            {sub.cancel_at_period_end ? (
              <Button size="sm" variant="secondary" onClick={onResume} isLoading={busy}>
                {t('subscription.resume')}
              </Button>
            ) : (
              <Button size="sm" variant="ghost" onClick={onCancel} disabled={busy}>
                {t('subscription.cancel')}
              </Button>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}
