import { resultOf, type CashCount, type CashCountState, type CountResult } from '../../api/cash-counts';
import type { BadgeVariant } from '../ui';
import { formatMoney, magnitude } from '../../utils/money';
import type { Translate } from './status';

/**
 * v1.63.13 (MVP §12 rule 47): how a count's difference is written - *Baseline* (nothing compared), *Balanced*, or *Shortage* / *Surplus* with the
 * amount without its sign (the server's sign: negative = shortage). Used by the dialog, the page, My collections and the slip.
 */
export const differenceText = (count: Pick<CashCount, 'is_baseline' | 'difference'>, currency: string, language: string, t: Translate): string => {
  const result = resultOf(count);
  if (result === 'shortage' || result === 'surplus') return `${t(`cashCounts.result.${result}`)} ${formatMoney(magnitude(count.difference ?? '0'), currency, language)}`;
  return t(`cashCounts.result.${result}`);
};

export const RESULT_VARIANT: Record<CountResult, BadgeVariant> = { baseline: 'neutral', balanced: 'success', shortage: 'danger', surplus: 'warning' };

export const STATE_VARIANT: Record<CashCountState, BadgeVariant> = { baseline: 'neutral', balanced: 'success', open: 'warning', reviewed: 'info', voided: 'secondary' };
