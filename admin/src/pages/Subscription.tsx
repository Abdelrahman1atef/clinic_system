import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Alert, Badge, Button, DetailCard, DetailRow, Input, PageHeader, SegmentedControl, Select, Skeleton, Table, TableBody, TableCard, TableCell, TableEmpty, TableHead, TableHeaderCell, TableRow, useToast,
} from '@clinic/ui';
import * as billingApi from '../api/billing';
import * as plansApi from '../api/plans';
import { isApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';
import BillingDialog from '../components/billing/BillingDialog';
import { EINVOICE_BADGE, INVOICE_BADGE, SUBSCRIPTION_BADGE, day, nameOf, sar } from '../components/billing/format';
import { dateLocale } from '@clinic/ui/date-locale';

type Dialog = { kind: 'change' } | { kind: 'retry' } | { kind: 'refund'; payment: billingApi.PaymentRow } | null;

/**
 * 032 (MVP v1.27 §25 rules B8–B13, B19; contracts/ui.md *Subscription*): one clinic's subscription — status, period, the
 * saved card, dunning, its events, invoices and payments — and finance's actions: change the plan (now or at renewal),
 * retry the charge, refund a payment (a fresh code is asked for).
 */
export default function Subscription() {
  const { id = '' } = useParams();
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const [data, setData] = useState<billingApi.SubscriptionDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [plans, setPlans] = useState<plansApi.Plan[]>([]);
  const [planId, setPlanId] = useState('');
  const [cycle, setCycle] = useState<billingApi.Cycle>('monthly');
  const [effective, setEffective] = useState<'now' | 'renewal'>('renewal');
  const [amount, setAmount] = useState('');
  const lang = i18n.language;
  const writable = can('billing:write');

  const load = useCallback(async () => {
    try {
      setData(await billingApi.subscription(id));
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }));
    }
  }, [id, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const openChange = async () => {
    if (!data) return;
    setPlanId(data.plan.id);
    setCycle(data.cycle);
    setEffective('renewal');
    setDialog({ kind: 'change' });
    if (plans.length === 0) setPlans(await plansApi.list('active').catch(() => []));
  };

  const done = async (message: string) => {
    toast.show({ variant: 'success', message });
    await load();
  };

  if (error) return <Alert variant="error">{error}</Alert>;
  if (!data) return <Skeleton />;
  const left = (p: billingApi.PaymentRow) => (Number(p.amount) - Number(p.refunded_amount)).toFixed(2);

  return (
    <>
      <PageHeader
        title={nameOf(data.organization, lang)}
        subtitle={t('billing.subscription_of', { plan: nameOf(data.plan, lang), cycle: t(`billing.cycles.${data.cycle}`) })}
        actions={
          writable ? (
            <>
              {data.status !== 'canceled' && (
                <Button variant="secondary" onClick={() => void openChange()}>
                  {t('billing.change_plan')}
                </Button>
              )}
              {data.status === 'past_due' && data.method === 'card' && <Button onClick={() => setDialog({ kind: 'retry' })}>{t('billing.retry_now')}</Button>}
            </>
          ) : undefined
        }
      />
      <div className="grid grid-cols-1 gap-ds-5 lg:grid-cols-2">
        <DetailCard title={t('billing.details')}>
          <DetailRow label={t('billing.status')} value={<Badge variant={SUBSCRIPTION_BADGE[data.status]}>{t(`billing.subscription_status.${data.status}`)}</Badge>} />
          <DetailRow label={t('billing.method')} value={t(`billing.methods.${data.method}`)} />
          <DetailRow label={t('billing.period')} value={`${day(data.current_period_start, lang)} – ${day(data.current_period_end, lang)}`} />
          <DetailRow label={t('billing.mrr')} value={sar(data.mrr, lang)} />
          {data.cancel_at_period_end && <DetailRow label={t('billing.cancellation')} value={t('billing.ends', { date: day(data.current_period_end, lang) })} />}
          {(data.scheduled_plan || data.scheduled_cycle) && (
            <DetailRow label={t('billing.scheduled')} value={`${nameOf(data.scheduled_plan ?? data.plan, lang)} · ${t(`billing.cycles.${data.scheduled_cycle ?? data.cycle}`)}`} />
          )}
          <DetailRow label={t('billing.card')} value={data.payment_method ? `${data.payment_method.brand} •••• ${data.payment_method.last4} (${String(data.payment_method.exp_month).padStart(2, '0')}/${data.payment_method.exp_year})` : '—'} />
          <DetailRow label={t('billing.clinic')} value={<Link className="text-primary hover:underline" to={`/tenants/${data.organization.id}?tab=subscription`}>{nameOf(data.organization, lang)}</Link>} />
        </DetailCard>
        <DetailCard title={t('billing.dunning')}>
          <DetailRow label={t('billing.past_due_since')} value={day(data.past_due_since, lang)} />
          <DetailRow label={t('billing.retry_count')} value={String(data.retry_count)} />
          <DetailRow label={t('billing.next_retry')} value={day(data.next_retry_at, lang)} />
          <DetailRow label={t('billing.hard_declined')} value={data.hard_declined ? t('billing.yes') : t('billing.no')} />
        </DetailCard>
      </div>

      <TableCard title={t('billing.invoices')} className="mt-ds-5">
        <Table>
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('billing.number')}</TableHeaderCell>
              <TableHeaderCell>{t('billing.issued')}</TableHeaderCell>
              <TableHeaderCell>{t('billing.status')}</TableHeaderCell>
              <TableHeaderCell>{t('billing.einvoice')}</TableHeaderCell>
              <TableHeaderCell align="end">{t('billing.total')}</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {data.invoices.length === 0 ? (
              <TableEmpty colSpan={5} message={t('billing.no_invoices')} />
            ) : (
              data.invoices.map((inv) => (
                <TableRow openOnClick key={inv.id}>
                  <TableCell>
                    <Link data-row-details to={`/platform-invoices/${inv.id}`} className="text-primary hover:underline">
                      {inv.number ?? t('billing.draft')}
                    </Link>
                  </TableCell>
                  <TableCell>{day(inv.issue_date, lang)}</TableCell>
                  <TableCell>
                    <Badge variant={INVOICE_BADGE[inv.status]}>{t(`billing.invoice_status.${inv.status}`)}</Badge>
                  </TableCell>
                  <TableCell>{inv.einvoice_status ? <Badge variant={EINVOICE_BADGE[inv.einvoice_status]}>{t(`billing.einvoice_status.${inv.einvoice_status}`)}</Badge> : '—'}</TableCell>
                  <TableCell align="end">{sar(inv.total, lang)}</TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </TableCard>

      <TableCard title={t('billing.payments')} className="mt-ds-5">
        <Table>
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('billing.date')}</TableHeaderCell>
              <TableHeaderCell>{t('billing.method')}</TableHeaderCell>
              <TableHeaderCell>{t('billing.status')}</TableHeaderCell>
              <TableHeaderCell align="end">{t('billing.amount')}</TableHeaderCell>
              <TableHeaderCell align="end">
                <span className="sr-only">{t('billing.actions')}</span>
              </TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {data.payments.length === 0 ? (
              <TableEmpty colSpan={5} message={t('billing.no_payments')} />
            ) : (
              data.payments.map((p) => (
                <TableRow key={p.id}>
                  <TableCell>{day(p.received_at ?? p.created_at, lang)}</TableCell>
                  <TableCell>
                    {t(`billing.methods.${p.method}`)}
                    {p.transfer_reference && <span className="ms-ds-1 text-sm text-text-secondary">({p.transfer_reference})</span>}
                  </TableCell>
                  <TableCell>
                    {t(`billing.payment_status.${p.status}`)}
                    {p.decline_code && <span className="ms-ds-1 text-sm text-text-secondary">({p.decline_code})</span>}
                  </TableCell>
                  <TableCell align="end">{sar(p.amount, lang)}</TableCell>
                  <TableCell align="end">
                    {can('billing:refund') && (p.status === 'succeeded' || p.status === 'partially_refunded') && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setAmount(left(p));
                          setDialog({ kind: 'refund', payment: p });
                        }}
                      >
                        {t('billing.refund')}
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </TableCard>

      <TableCard title={t('billing.events')} className="mt-ds-5">
        <Table>
          <TableBody>
            {data.events.map((e) => (
              <TableRow key={e.id}>
                <TableCell>{new Date(e.created_at).toLocaleString(dateLocale(lang))}</TableCell>
                <TableCell>{t(`billing.event_kinds.${e.kind}`, { defaultValue: e.kind })}</TableCell>
                <TableCell>{t(`billing.actors.${e.actor}`)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableCard>

      <BillingDialog
        open={dialog?.kind === 'change'}
        title={t('billing.change_plan')}
        explain={t('billing.change_plan_explain')}
        confirmLabel={t('billing.change_plan')}
        valid={!!planId}
        onClose={() => setDialog(null)}
        onConfirm={async (reason) => {
          const result = await billingApi.changePlan(id, { plan_id: planId, cycle, effective, reason });
          await done(result.applied === 'now' ? t('billing.changed_now') : t('billing.changed_renewal'));
        }}
      >
        <Select name="plan" label={t('billing.plan')} value={planId} onChange={(e) => setPlanId(e.target.value)} options={plans.map((p) => ({ value: p.id, label: nameOf(p, lang) }))} />
        <SegmentedControl name="cycle" label={t('billing.cycle')} value={cycle} onChange={(v) => v && setCycle(v)} options={[{ value: 'monthly', label: t('billing.cycles.monthly') }, { value: 'yearly', label: t('billing.cycles.yearly') }]} />
        <SegmentedControl name="effective" label={t('billing.effective')} value={effective} onChange={(v) => v && setEffective(v)} options={[{ value: 'renewal', label: t('billing.at_renewal') }, { value: 'now', label: t('billing.now') }]} />
      </BillingDialog>

      <BillingDialog
        open={dialog?.kind === 'retry'}
        title={t('billing.retry_now')}
        explain={t('billing.retry_explain')}
        confirmLabel={t('billing.retry_now')}
        onClose={() => setDialog(null)}
        onConfirm={async (reason) => {
          const result = await billingApi.retry(id, reason);
          await done(t(`billing.retry_outcome.${result.outcome}`, { defaultValue: result.outcome }));
        }}
      />

      <BillingDialog
        open={dialog?.kind === 'refund'}
        title={t('billing.refund')}
        explain={dialog?.kind === 'refund' ? t('billing.refund_explain', { left: sar(left(dialog.payment), lang) }) : ''}
        confirmLabel={t('billing.refund')}
        danger
        valid={Number(amount) > 0}
        onClose={() => setDialog(null)}
        onConfirm={async (reason) => {
          if (dialog?.kind !== 'refund') return;
          const result = await billingApi.refund(dialog.payment.id, { amount, reason });
          await done(t('billing.refunded', { number: result.number }));
        }}
      >
        <Input name="amount" type="number" min="0.01" step="0.01" label={t('billing.amount')} value={amount} onChange={(e) => setAmount(e.target.value)} />
      </BillingDialog>
    </>
  );
}
