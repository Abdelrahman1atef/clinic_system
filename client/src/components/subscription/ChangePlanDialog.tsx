import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Modal, SegmentedControl, Select } from '../ui';
import * as subscriptionApi from '../../api/subscription';
import { isApiError } from '../../api/client';
import { formatMoney } from '../../utils/money';
import { planName } from './status';

interface ChangePlanDialogProps {
  open: boolean;
  data: subscriptionApi.SubscriptionOverview;
  onClose: () => void;
  onChanged: (next: subscriptionApi.SubscriptionOverview) => void;
}

/**
 * 032 (MVP v1.27 §25 rule B13): choose another plan or cycle and see, before confirming, whether it applies now (an
 * upgrade, charged on the saved card with the prorated amount) or at the renewal (a downgrade or cycle change) — and
 * which limits the clinic already exceeds on the smaller plan (nothing is removed).
 */
export default function ChangePlanDialog({ open, data, onClose, onChanged }: ChangePlanDialogProps) {
  const { t, i18n } = useTranslation();
  const sub = data.subscription!;
  const [planId, setPlanId] = useState(sub.plan.id);
  const [cycle, setCycle] = useState<subscriptionApi.Cycle>(sub.cycle);
  const [preview, setPreview] = useState<subscriptionApi.ChangePreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const money = (v: string) => formatMoney(v, 'SAR', i18n.language);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setPreview(null);
    setError(null);
    subscriptionApi
      .previewChange({ plan_id: planId, cycle })
      .then((p) => !cancelled && setPreview(p))
      .catch((err) => !cancelled && setError(isApiError(err) ? err.message : t('errors.unexpected')));
    return () => {
      cancelled = true;
    };
  }, [open, planId, cycle, t]);

  const confirm = async () => {
    setSaving(true);
    setError(null);
    try {
      onChanged(await subscriptionApi.change({ plan_id: planId, cycle }));
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setSaving(false);
    }
  };

  const plans = data.plans.some((p) => p.id === sub.plan.id) ? data.plans : [{ ...sub.plan, monthly: { subtotal: '', vat: '', total: '' }, yearly: { subtotal: '', vat: '', total: '' } }, ...data.plans];
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('subscription.change_plan')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button onClick={() => void confirm()} isLoading={saving} disabled={!preview || preview.kind === 'none'}>
            {preview?.effective === 'now' ? t('subscription.upgrade_now') : t('subscription.schedule_change')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-ds-4">
        <Select
          name="change-plan"
          label={t('subscription.plan')}
          value={planId}
          onChange={(e) => setPlanId(e.target.value)}
          options={plans.map((p) => ({ value: p.id, label: planName(p, i18n.language) }))}
        />
        <SegmentedControl
          name="change-cycle"
          label={t('subscription.billing_cycle')}
          value={cycle}
          onChange={(value) => value && setCycle(value)}
          options={[
            { value: 'monthly', label: t('subscription.cycle.monthly') },
            { value: 'yearly', label: t('subscription.cycle.yearly') },
          ]}
        />
        {error && <Alert variant="error">{error}</Alert>}
        {preview && preview.kind === 'none' && <p className="text-text-secondary">{t('subscription.no_change')}</p>}
        {preview && preview.effective === 'now' && preview.amount_due && (
          <Alert variant="info">{t('subscription.upgrade_preview', { total: money(preview.amount_due.total), vat: money(preview.amount_due.vat) })}</Alert>
        )}
        {preview && preview.effective === 'renewal' && <Alert variant="info">{t('subscription.renewal_preview')}</Alert>}
        {preview && preview.over_limits.length > 0 && (
          <Alert variant="warning">
            <p>{t('subscription.over_limits')}</p>
            <ul className="mt-ds-1 list-disc ps-ds-5">
              {preview.over_limits.map((o) => (
                <li key={o.limit}>{t('subscription.over_limit_line', { limit: t(`planUsage.limit_names.${o.limit}`), used: o.used, allowed: o.allowed })}</li>
              ))}
            </ul>
          </Alert>
        )}
      </div>
    </Modal>
  );
}
