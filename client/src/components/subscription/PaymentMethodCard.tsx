import { useTranslation } from 'react-i18next';
import { CreditCard } from 'lucide-react';
import { Button, Card } from '../ui';
import type { SubscriptionOverview } from '../../api/subscription';

/**
 * 032 (MVP v1.27 §25 rules B4, B10–B11): the saved card — brand, last four digits and expiry only — and *Replace card*,
 * which opens the gateway's card-saving page (a past-due subscription is charged on the new card at once).
 */
export default function PaymentMethodCard({ method, busy, onReplace }: { method: SubscriptionOverview['payment_method']; busy: boolean; onReplace: () => void }) {
  const { t } = useTranslation();
  return (
    <Card title={t('subscription.payment_method')}>
      {method ? (
        <p className="flex items-center gap-ds-2 text-md text-text">
          <CreditCard className="h-5 w-5 text-text-secondary" aria-hidden="true" />
          {t('subscription.card_line', { brand: t(`subscription.brands.${method.brand}`, { defaultValue: method.brand }), last4: method.last4, month: String(method.exp_month).padStart(2, '0'), year: method.exp_year })}
        </p>
      ) : (
        <p className="text-text-secondary">{t('subscription.no_card')}</p>
      )}
      <Button className="mt-ds-3" size="sm" variant="secondary" onClick={onReplace} isLoading={busy}>
        {method ? t('subscription.replace_card') : t('subscription.add_card')}
      </Button>
    </Card>
  );
}
