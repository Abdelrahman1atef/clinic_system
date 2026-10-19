import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert, Badge, Button, DetailCard, DetailRow, SegmentedControl, Select, Skeleton, useToast } from '@clinic/ui';
import * as billingApi from '../../api/billing';
import * as plansApi from '../../api/plans';
import { isApiError } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import BillingDialog from '../billing/BillingDialog';
import { SUBSCRIPTION_BADGE, day, nameOf, sar } from '../billing/format';

/**
 * 032 (MVP v1.27 §25 rule B12; contracts/ui.md *Clinic → Subscription*): the clinic's subscription at a glance — status,
 * plan, method, period, monthly-recurring amount — with links to its detail and invoices, and *Set bank transfer*
 * (plan, cycle, reason) for yearly and enterprise clinics.
 */
export default function SubscriptionTab({ tenantId }: { tenantId: string }) {
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const [rows, setRows] = useState<billingApi.SubscriptionRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [plans, setPlans] = useState<plansApi.Plan[]>([]);
  const [planId, setPlanId] = useState('');
  const [cycle, setCycle] = useState<billingApi.Cycle>('yearly');
  const lang = i18n.language;

  const load = useCallback(async () => {
    try {
      setRows((await billingApi.subscriptions({ organization_id: tenantId })).items);
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }));
    }
  }, [tenantId, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const openDialog = async () => {
    setOpen(true);
    if (plans.length === 0) {
      const list = await plansApi.list('active').catch(() => []);
      setPlans(list);
      setPlanId((current) => current || list[0]?.id || '');
    }
  };

  if (error) return <Alert variant="error">{error}</Alert>;
  if (!rows) return <Skeleton />;
  const live = rows.find((r) => r.status !== 'canceled') ?? null;

  return (
    <div className="space-y-ds-4">
      {live ? (
        <DetailCard title={t('billing.subscription')}>
          <DetailRow label={t('billing.status')} value={<Badge variant={SUBSCRIPTION_BADGE[live.status]}>{t(`billing.subscription_status.${live.status}`)}</Badge>} />
          <DetailRow label={t('billing.plan')} value={`${nameOf(live.plan, lang)} · ${t(`billing.cycles.${live.cycle}`)}`} />
          <DetailRow label={t('billing.method')} value={t(`billing.methods.${live.method}`)} />
          <DetailRow label={t('billing.renews')} value={day(live.current_period_end, lang)} />
          <DetailRow label={t('billing.mrr')} value={sar(live.mrr, lang)} />
        </DetailCard>
      ) : (
        <p className="text-text-secondary">{t('billing.no_subscription')}</p>
      )}
      <div className="flex flex-wrap gap-ds-2">
        {live && (
          <Link to={`/subscriptions/${live.id}`} className="inline-flex">
            <Button variant="secondary" type="button">{t('billing.open_subscription')}</Button>
          </Link>
        )}
        <Link to={`/platform-invoices?organization_id=${tenantId}`} className="inline-flex">
          <Button variant="secondary" type="button">{t('billing.invoices')}</Button>
        </Link>
        {can('billing:write') && (!live || live.method === 'card') && <Button onClick={() => void openDialog()}>{t('billing.set_bank_transfer')}</Button>}
      </div>
      <BillingDialog
        open={open}
        title={t('billing.set_bank_transfer')}
        explain={live ? t('billing.bank_transfer_switch_explain') : t('billing.bank_transfer_explain')}
        confirmLabel={t('billing.set_bank_transfer')}
        valid={!!planId}
        onClose={() => setOpen(false)}
        onConfirm={async (reason) => {
          await billingApi.setBankTransfer(tenantId, { plan_id: planId, cycle, reason });
          toast.show({ variant: 'success', message: t('billing.bank_transfer_set') });
          await load();
        }}
      >
        <Select name="plan" label={t('billing.plan')} value={planId} onChange={(e) => setPlanId(e.target.value)} options={plans.map((p) => ({ value: p.id, label: nameOf(p, lang) }))} />
        <SegmentedControl name="cycle" label={t('billing.cycle')} value={cycle} onChange={(v) => v && setCycle(v)} options={[{ value: 'monthly', label: t('billing.cycles.monthly') }, { value: 'yearly', label: t('billing.cycles.yearly') }]} />
      </BillingDialog>
    </div>
  );
}
