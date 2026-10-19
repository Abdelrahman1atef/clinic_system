import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Card, SegmentedControl } from '../ui';
import type { Cycle, PlanOption } from '../../api/subscription';
import { formatMoney } from '../../utils/money';
import { planName } from './status';

interface PlanPickerProps {
  plans: PlanOption[];
  busy: boolean;
  onChoose: (plan: PlanOption, cycle: Cycle) => void;
}

/**
 * 032 (MVP v1.27 §25 rule B3): the public plans with their price for the chosen cycle, VAT shown — one click on a plan
 * opens the gateway's page. Prices are placeholders until the owner sets them (decision D4).
 */
export default function PlanPicker({ plans, busy, onChoose }: PlanPickerProps) {
  const { t, i18n } = useTranslation();
  const [cycle, setCycle] = useState<Cycle>('monthly');
  const money = (v: string) => formatMoney(v, 'SAR', i18n.language);

  return (
    <Card title={t('subscription.choose_plan')}>
      <SegmentedControl
        name="cycle"
        label={t('subscription.billing_cycle')}
        value={cycle}
        onChange={(value) => value && setCycle(value)}
        options={[
          { value: 'monthly', label: t('subscription.cycle.monthly') },
          { value: 'yearly', label: t('subscription.cycle.yearly') },
        ]}
      />
      {plans.length === 0 ? (
        <p className="mt-ds-4 text-text-secondary">{t('subscription.no_plans')}</p>
      ) : (
        <ul className="mt-ds-4 grid grid-cols-1 gap-ds-4 md:grid-cols-2 xl:grid-cols-3">
          {plans.map((plan) => {
            const price = plan[cycle];
            return (
              <li key={plan.id} className="flex flex-col gap-ds-2 rounded-md border border-border p-ds-4" data-testid={`plan-${plan.code}`}>
                <p className="text-md font-semibold text-text">{planName(plan, i18n.language)}</p>
                <p className="text-xl font-bold text-text">
                  {money(price.total)}
                  <span className="ms-ds-1 text-sm font-normal text-text-secondary">{t(`subscription.per_${cycle}`)}</span>
                </p>
                <p className="text-sm text-text-secondary">{t('subscription.price_breakdown', { subtotal: money(price.subtotal), vat: money(price.vat) })}</p>
                <Button className="mt-auto" onClick={() => onChoose(plan, cycle)} disabled={busy}>
                  {t('subscription.subscribe')}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-ds-4 text-sm text-text-secondary">{t('subscription.secure_note')}</p>
    </Card>
  );
}
