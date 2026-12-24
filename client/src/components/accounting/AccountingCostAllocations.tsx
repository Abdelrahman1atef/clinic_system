import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Card, PageHeader, Skeleton } from '../ui';
import * as accounting from '../../api/accounting';
import { usePermissions } from '../../hooks/usePermissions';
import { useConfirm } from '../../hooks/useConfirm';
import { useCurrency } from '../../hooks/useCurrency';
import { formatMoney } from '../../utils/money';

/**
 * 079 (#136): the screen the monthly close was missing.
 *
 * The close counts every cost allocation still in `draft`, and a month cannot be published while one is there - but until this screen the only
 * way to approve one was an API call nobody could see, so the count was a refusal with no exit in the app. The owner's condition on this work
 * is that the screen explains itself in plain language: the intro says what an allocation is, why the month waits for it, and what approving
 * does. Nothing here needs a word explained twice.
 *
 * Preparing an allocation is not on this screen: it starts from an expense line in the ledger, and picking one is a separate flow.
 */
export default function AccountingCostAllocations() {
  const { t, i18n } = useTranslation();
  const { can } = usePermissions();
  const { confirm, confirmDialog } = useConfirm();
  const { currency, digits } = useCurrency();
  const [rows, setRows] = useState<accounting.CostAllocation[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const money = (minor: string) => formatMoney(Number(minor) / 10 ** digits, currency, i18n.language);
  const label = (line: accounting.CostAllocationLine) => (i18n.language === 'ar' ? line.label_ar || line.label_en : line.label_en);

  const reload = useCallback(async () => {
    try {
      setRows(await accounting.getCostAllocations());
      setError('');
    } catch (err) {
      // The one refusal worth its own sentence: there is nothing to allocate until the books are activated, and that is a different job.
      const message = err instanceof Error ? err.message : '';
      setError(/book_not_activated/.test(message) ? t('accounting.cost_allocations.book_inactive') : t('accounting.cost_allocations.load_error'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void reload();
  }, [reload]);

  async function approve(row: accounting.CostAllocation) {
    if (!(await confirm(t('accounting.cost_allocations.confirm_approve')))) return;
    setBusy(row.id);
    setError('');
    setNotice('');
    try {
      await accounting.approveCostAllocation(row.id);
      setNotice(t('accounting.cost_allocations.approved'));
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('accounting.cost_allocations.approve_error'));
    } finally {
      setBusy('');
    }
  }

  const waiting = rows.filter((row) => row.status === 'draft').length;

  return (
    <div className="space-y-4">
      <PageHeader title={t('accounting.cost_allocations.title')} />
      {confirmDialog}
      <p className="text-sm text-text-secondary">{t('accounting.cost_allocations.intro')}</p>
      {error && <Alert variant="error">{error}</Alert>}
      {notice && <Alert variant="success">{notice}</Alert>}
      {loading && <Skeleton className="h-24 w-full" />}
      {!loading && !error && (
        <Card>
          <p className="text-sm font-medium text-text" data-testid="cost-allocations-waiting">
            {waiting === 0 ? t('accounting.cost_allocations.empty') : t('accounting.cost_allocations.waiting', { count: waiting })}
          </p>
          {rows.length > 0 && (
            <table className="mt-3 w-full text-sm">
              <thead>
                <tr className="text-start text-text-secondary">
                  <th className="py-1 text-start">{t('accounting.cost_allocations.column.expense')}</th>
                  <th className="py-1 text-start">{t('accounting.cost_allocations.column.day')}</th>
                  <th className="py-1 text-end">{t('accounting.cost_allocations.column.amount')}</th>
                  <th className="py-1 text-start">{t('accounting.cost_allocations.column.split')}</th>
                  <th className="py-1 text-start">{t('accounting.cost_allocations.column.status')}</th>
                  <th className="py-1" />
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className="border-t border-border align-top" data-testid={`cost-allocation-${row.id}`}>
                    <td className="py-2">
                      {row.source_line.account.code} · {i18n.language === 'ar' ? row.source_line.account.name_ar : row.source_line.account.name_en}
                    </td>
                    <td className="py-2 tabular-nums">{row.source_effective_day}</td>
                    <td className="py-2 text-end tabular-nums">{money(row.source_amount_minor)}</td>
                    <td className="py-2">
                      <ul className="space-y-0.5">
                        {row.lines.map((line) => (
                          <li key={line.id}>
                            {label(line)}
                            <span className="text-text-secondary">{` · ${money(line.amount_minor)}`}</span>
                          </li>
                        ))}
                      </ul>
                    </td>
                    <td className="py-2">{t(`accounting.cost_allocations.status.${row.status}`)}</td>
                    <td className="py-2 text-end">
                      {row.status === 'draft' && can('accounting', 'approve') && (
                        <Button size="sm" isLoading={busy === row.id} onClick={() => void approve(row)}>
                          {t('accounting.cost_allocations.approve')}
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}
    </div>
  );
}
