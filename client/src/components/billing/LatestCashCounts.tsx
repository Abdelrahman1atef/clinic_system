import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { cashCountsApi, resultOf, type CashCount } from '../../api/cash-counts';
import { formatDay, localToday } from '../../utils/date';
import { formatMoney } from '../../utils/money';
import { useFormatTime } from '../../utils/time';
import { clockTime } from '../reports/format';
import { Badge, Card, Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow } from '../ui';
import { differenceText, RESULT_VARIANT, STATE_VARIANT } from './cashCountText';

/**
 * v1.63.13 (MVP §12 rule 47, *Where*): the cashier's latest counts on *My collections* - what was counted, the result and its state. A shortage is
 * never kept from the person it is recorded against, so the card shows the last three whatever they say. Nothing is rendered without a count (or
 * when the read is refused): the page is the person's collections first.
 */
export function LatestCashCounts({ cashierId, currency }: { cashierId: string; currency: string }) {
  const { t, i18n } = useTranslation();
  const formatTime = useFormatTime();
  const [counts, setCounts] = useState<CashCount[]>([]);

  useEffect(() => {
    let live = true;
    cashCountsApi
      .list({ cashier_id: cashierId, take: 3 })
      .then((page) => {
        if (live) setCounts(page.items);
      })
      .catch(() => {
        if (live) setCounts([]);
      });
    return () => {
      live = false;
    };
  }, [cashierId]);

  if (counts.length === 0) return null;
  const language = i18n.language;
  return (
    <Card title={t('cashCounts.latest.title')} className="mb-ds-4">
      <Table>
        <TableHead>
          <TableRow>
            <TableHeaderCell>{t('cashCounts.counted_at')}</TableHeaderCell>
            <TableHeaderCell>{t('cashCounts.counted')}</TableHeaderCell>
            <TableHeaderCell>{t('cashCounts.difference')}</TableHeaderCell>
            <TableHeaderCell>{t('common.status')}</TableHeaderCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {counts.map((c) => (
            <TableRow key={c.id}>
              <TableCell className="whitespace-nowrap"><span dir="ltr">{`${formatDay(localToday(new Date(c.counted_at)), language)} ${formatTime(clockTime(c.counted_at))}`}</span></TableCell>
              <TableCell className="whitespace-nowrap">{formatMoney(c.counted_amount, currency, language)}</TableCell>
              <TableCell><Badge variant={RESULT_VARIANT[resultOf(c)]}>{differenceText(c, currency, language, t)}</Badge></TableCell>
              <TableCell><Badge variant={STATE_VARIANT[c.state]}>{t(`cashCounts.state.${c.state}`)}</Badge></TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Card>
  );
}

export default LatestCashCounts;
