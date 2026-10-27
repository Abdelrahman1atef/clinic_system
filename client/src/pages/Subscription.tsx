import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CreditCard } from 'lucide-react';
import * as subscriptionApi from '../api/subscription';
import { isApiError } from '../api/client';
import { Alert, PageHeader, Skeleton, useToast } from '../components/ui';
import StatusCard from '../components/subscription/StatusCard';
import PlanPicker from '../components/subscription/PlanPicker';
import PaymentMethodCard from '../components/subscription/PaymentMethodCard';
import InvoicesTable from '../components/subscription/InvoicesTable';
import ChangePlanDialog from '../components/subscription/ChangePlanDialog';
import CancelDialog from '../components/subscription/CancelDialog';
import { goToGateway } from '../components/subscription/status';
import { usePermissions } from '../hooks/usePermissions';

const POLL_MS = 1500;
const POLL_LIMIT = 20;
/** Audit 2026-10-19 (P3): a payment id is a UUID — anything else in `?payment=` would be pasted into the API path. */
const PAYMENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type ReturnState = { kind: 'payment' | 'card'; phase: 'waiting' | 'succeeded' | 'failed' | 'canceled' | 'pending'; decline?: 'soft' | 'hard' | null };

/**
 * 032 (MVP v1.27 §25 part 3, contracts/ui.md *Subscription*): the Owner's subscription — where the clinic stands, the
 * plans to subscribe to (or *Pay now* when a payment failed), the saved card and the invoices. Paying happens on the
 * gateway's own page; on the way back the page asks the server (which asked the gateway) until the payment is settled.
 * Subscription Read shows it, Subscription Manage acts (Owner only).
 */
export default function Subscription() {
  const { t } = useTranslation();
  const toast = useToast();
  const { can } = usePermissions();
  const canManage = can('subscription', 'manage');
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState<subscriptionApi.SubscriptionOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [changeOpen, setChangeOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [returned, setReturned] = useState<ReturnState | null>(null);

  const load = useCallback(async () => {
    try {
      const next = await subscriptionApi.get();
      setData(next);
      setError(null);
      return next;
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
      return null;
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  // Back from the gateway: `?payment=<id>` is polled until settled; `?card=1` until the new card shows.
  useEffect(() => {
    const rawPayment = params.get('payment');
    // Audit 2026-10-19 (P3): only a payment id is polled; any other value is dropped with the parameters.
    const paymentId = rawPayment && PAYMENT_ID.test(rawPayment) ? rawPayment : null;
    const card = params.get('card');
    if (!paymentId && !card) {
      if (rawPayment !== null) setParams({}, { replace: true });
      return;
    }
    let cancelled = false;
    setParams({}, { replace: true });
    void (async () => {
      setReturned({ kind: paymentId ? 'payment' : 'card', phase: 'waiting' });
      for (let attempt = 0; attempt < POLL_LIMIT && !cancelled; attempt += 1) {
        if (paymentId) {
          const status = await subscriptionApi.paymentStatus(paymentId).catch(() => null);
          if (status && status.status !== 'pending') {
            setReturned({ kind: 'payment', phase: status.status === 'succeeded' ? 'succeeded' : status.status === 'canceled' ? 'canceled' : 'failed', decline: status.decline_kind });
            await load();
            return;
          }
        } else {
          const next = await load();
          if (next?.payment_method && new Date(next.payment_method.saved_at).getTime() >= Number(card)) {
            setReturned({ kind: 'card', phase: 'succeeded' });
            return;
          }
        }
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      }
      if (!cancelled) setReturned((r) => (r ? { ...r, phase: 'pending' } : r));
    })();
    return () => {
      cancelled = true;
    };
    // Runs once per return from the gateway (the parameters are cleared at once).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const act = async (fn: () => Promise<subscriptionApi.SubscriptionOverview | subscriptionApi.CheckoutStart>) => {
    setBusy(true);
    try {
      const result = await fn();
      if ('checkout_url' in result) {
        goToGateway(result.checkout_url);
        return;
      }
      setData(result);
    } catch (err) {
      toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
      // 044 (audit FIN-01): a conflict means the subscription moved meanwhile — e.g. a payment already received was
      // applied instead of opening the gateway — so the page reads it again.
      if (isApiError(err) && err.status === 409) void load();
    } finally {
      setBusy(false);
    }
  };

  const sub = data?.subscription ?? null;
  const subscribed = sub && sub.status !== 'incomplete';
  return (
    <div>
      <PageHeader title={t('subscription.title')} icon={<CreditCard />} subtitle={t('subscription.subtitle')} />
      {error && <Alert variant="error" className="mb-ds-4">{error}</Alert>}
      {returned && <ReturnAlert state={returned} />}
      {!data ? (
        !error && <Skeleton />
      ) : (
        <div className="flex flex-col gap-ds-6">
          {data.gateway === 'none' && <Alert variant="warning">{t('subscription.gateway_unavailable')}</Alert>}
          <StatusCard
            data={data}
            busy={busy || !canManage}
            onPay={() => void act(subscriptionApi.pay)}
            onChange={() => setChangeOpen(true)}
            onCancel={() => setCancelOpen(true)}
            onResume={() => void act(subscriptionApi.resume)}
            onUnschedule={() => void act(subscriptionApi.unschedule)}
          />
          {!subscribed && canManage && <PlanPicker plans={data.plans} busy={busy || data.gateway === 'none'} onChoose={(plan, cycle) => void act(() => subscriptionApi.checkout({ plan_id: plan.id, cycle }))} />}
          {(subscribed || data.payment_method) && <PaymentMethodCard method={data.payment_method} busy={busy || !canManage} onReplace={() => void act(subscriptionApi.cardSetup)} />}
          <InvoicesTable invoices={data.invoices} />
        </div>
      )}
      {data && sub && changeOpen && (
        <ChangePlanDialog
          open={changeOpen}
          data={data}
          onClose={() => setChangeOpen(false)}
          onChanged={(next) => {
            setData(next);
            setChangeOpen(false);
            toast.show({ variant: 'success', message: t('subscription.changed') });
          }}
        />
      )}
      <CancelDialog
        open={cancelOpen}
        periodEnd={sub?.current_period_end ?? null}
        busy={busy}
        onClose={() => setCancelOpen(false)}
        onConfirm={() => void act(subscriptionApi.cancel).then(() => setCancelOpen(false))}
      />
    </div>
  );
}

function ReturnAlert({ state }: { state: ReturnState }) {
  const { t } = useTranslation();
  const variant = state.phase === 'succeeded' ? 'success' : state.phase === 'failed' ? 'error' : state.phase === 'canceled' ? 'warning' : 'info';
  const key =
    state.phase === 'failed' ? `subscription.return_failed_${state.decline === 'hard' ? 'hard' : 'soft'}` : `subscription.return_${state.kind}_${state.phase}`;
  return (
    <div role="status" className="mb-ds-4">
      <Alert variant={variant}>{t(key)}</Alert>
    </div>
  );
}
