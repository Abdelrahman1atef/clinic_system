import { useTranslation } from 'react-i18next';
import { formatMoney, magnitude } from '../../utils/money';
import { Badge } from '../ui';

export interface CreditDueAmountProps {
  /** The balance as the server sends it — below zero ("-92.00"). */
  amount: string;
  currency: string;
}

/**
 * MVP v1.17 §12 rule 20: a credit note credits a share up to what remains of it, so a share already paid can end below zero —
 * the clinic owes that much back. A table cell shows it as the positive amount with a *Credit due* chip, never as a minus sign.
 */
export function CreditDueAmount({ amount, currency }: CreditDueAmountProps) {
  const { t, i18n } = useTranslation();
  return (
    <span className="inline-flex flex-wrap items-center gap-ds-2">
      <span>{formatMoney(magnitude(amount), currency, i18n.language)}</span>
      <Badge variant="info">{t('billing.credit_due')}</Badge>
    </span>
  );
}

export default CreditDueAmount;
