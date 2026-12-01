import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Inbox, Scale } from 'lucide-react';
import { cashCountsApi, resultOf, type CashCount } from '../api/cash-counts';
import * as branchesApi from '../api/branches';
import { isApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { usePermissions } from '../hooks/usePermissions';
import { formatDay, localToday } from '../utils/date';
import { formatMoney } from '../utils/money';
import { useFormatTime } from '../utils/time';
import { clockTime } from '../components/reports/format';
import { CashCountDetailDialog } from '../components/billing/CashCountDetailDialog';
import { differenceText, RESULT_VARIANT, STATE_VARIANT } from '../components/billing/cashCountText';
import { personName } from '../components/billing/status';
import {
  Alert, Badge, Button, Chip, FilterBar, FilterBarItem, Input, PageHeader, Pagination, Select, Skeleton, Table, TableActions, TableBody, TableCard, TableCell, TableEmpty, TableHead, TableHeaderCell, TableRow,
} from '../components/ui';

const PAGE_SIZE = 20;

/**
 * v1.63.13 (MVP §12 rule 47, *Where*): the cash counts of the clinic, newest first - filtered by cashier, branch, period and *Open differences*
 * (shortages and surpluses nobody has reviewed yet). A row opens the count with every figure, its review and void. Cash Counts Read: the accounts
 * desk and the Owner read everyone's, anyone else only the counts recorded against them (the server narrows the list).
 */
export default function CashCounts() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const { can } = usePermissions();
  const formatTime = useFormatTime();
  const language = i18n.language;
  const currency = user?.organization?.currency ?? 'SAR';
  const [items, setItems] = useState<CashCount[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [cashierId, setCashierId] = useState('');
  const [branchId, setBranchId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [openOnly, setOpenOnly] = useState(false);
  const [branches, setBranches] = useState<branchesApi.Branch[]>([]);
  // The cashiers seen so far (a filter needs them even after it has narrowed the list to one).
  const [cashiers, setCashiers] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<CashCount | null>(null);

  useEffect(() => {
    if (can('branches', 'read')) branchesApi.list().then(setBranches).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await cashCountsApi.list({
        cashier_id: cashierId || undefined,
        branch_id: branchId || undefined,
        from: from || undefined,
        to: to || undefined,
        open: openOnly || undefined,
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
      });
      setItems(result.items);
      setTotal(result.total);
      setCashiers((prev) => ({ ...prev, ...Object.fromEntries(result.items.map((c) => [c.cashier.id, personName(c.cashier, language)])) }));
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setLoading(false);
    }
  }, [cashierId, branchId, from, to, openOnly, page, language, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const filter = <T,>(setter: (v: T) => void) => (v: T) => {
    setter(v);
    setPage(1);
  };

  const money = (v: string | null) => (v === null ? '—' : formatMoney(v, currency, language));
  const at = (iso: string) => `${formatDay(localToday(new Date(iso)), language)} ${formatTime(clockTime(iso))}`;
  const branchName = (c: CashCount) => (language === 'ar' && c.branch.name_ar ? c.branch.name_ar : c.branch.name) ?? '—';
  // Only the latest live count of a cashier in a branch can be voided: a later one on this page rules it out (the server has the last word).
  const maybeLatest = (c: CashCount) => !items.some((o) => o.id !== c.id && o.state !== 'voided' && o.cashier.id === c.cashier.id && o.branch.id === c.branch.id && o.counted_at > c.counted_at);

  return (
    <div>
      <PageHeader title={t('cashCounts.title')} icon={<Scale />} subtitle={t('cashCounts.subtitle')} />
      {error && <Alert variant="error" className="mb-ds-4">{error}</Alert>}

      <FilterBar>
        <FilterBarItem>
          <Select
            name="cash-count-cashier"
            aria-label={t('cashCounts.cashier')}
            value={cashierId}
            onChange={(e) => filter(setCashierId)(e.target.value)}
            options={[{ value: '', label: t('cashCounts.all_cashiers') }, ...Object.entries(cashiers).map(([value, label]) => ({ value, label }))]}
          />
        </FilterBarItem>
        {branches.length > 1 && (
          <FilterBarItem>
            <Select
              name="cash-count-branch"
              aria-label={t('cashCounts.branch')}
              value={branchId}
              onChange={(e) => filter(setBranchId)(e.target.value)}
              options={[{ value: '', label: t('cashCounts.all_branches') }, ...branches.map((b) => ({ value: b.id, label: b.name }))]}
            />
          </FilterBarItem>
        )}
        <FilterBarItem>
          <Input name="cash-count-from" type="date" dir="ltr" aria-label={t('cashCounts.from')} value={from} onChange={(e) => filter(setFrom)(e.target.value)} />
        </FilterBarItem>
        <FilterBarItem>
          <Input name="cash-count-to" type="date" dir="ltr" aria-label={t('cashCounts.to')} value={to} onChange={(e) => filter(setTo)(e.target.value)} />
        </FilterBarItem>
        <FilterBarItem>
          <Chip size="md" pressed={openOnly} onClick={() => filter(setOpenOnly)(!openOnly)}>{t('cashCounts.open_differences')}</Chip>
        </FilterBarItem>
      </FilterBar>

      <TableCard>
        <Table rowOffset={(page - 1) * PAGE_SIZE}>
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('cashCounts.counted_at')}</TableHeaderCell>
              <TableHeaderCell>{t('cashCounts.cashier')}</TableHeaderCell>
              <TableHeaderCell>{t('cashCounts.branch')}</TableHeaderCell>
              <TableHeaderCell>{t('cashCounts.counted')}</TableHeaderCell>
              <TableHeaderCell>{t('cashCounts.expected')}</TableHeaderCell>
              <TableHeaderCell>{t('cashCounts.difference')}</TableHeaderCell>
              <TableHeaderCell>{t('common.status')}</TableHeaderCell>
              <TableHeaderCell>{t('cashCounts.counted_by')}</TableHeaderCell>
              <TableHeaderCell>{t('common.actions')}</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {loading && items.length === 0 ? (
              <TableRow>
                <TableCell colSpan={9}><Skeleton /></TableCell>
              </TableRow>
            ) : items.length === 0 ? (
              <TableEmpty message={openOnly ? t('cashCounts.empty_open') : t('cashCounts.empty')} colSpan={9} icon={<Inbox />} />
            ) : (
              items.map((c) => (
                <TableRow openOnClick key={c.id} className="cursor-pointer">
                  <TableCell className="whitespace-nowrap"><span dir="ltr">{at(c.counted_at)}</span></TableCell>
                  <TableCell>{personName(c.cashier, language)}</TableCell>
                  <TableCell>{branchName(c)}</TableCell>
                  <TableCell className="whitespace-nowrap">{money(c.counted_amount)}</TableCell>
                  <TableCell className="whitespace-nowrap">{money(c.expected_amount)}</TableCell>
                  <TableCell>
                    <Badge variant={RESULT_VARIANT[resultOf(c)]}>{differenceText(c, currency, language, t)}</Badge>
                  </TableCell>
                  <TableCell>
                    <Badge variant={STATE_VARIANT[c.state]}>{t(`cashCounts.state.${c.state}`)}</Badge>
                  </TableCell>
                  <TableCell>{personName(c.counted_by, language)}</TableCell>
                  <TableCell>
                    <TableActions>
                      <Button data-row-details size="sm" variant="ghost" aria-label={t('cashCounts.open_named', { name: personName(c.cashier, language) })} onClick={() => setSelected(c)}>
                        {t('cashCounts.open')}
                      </Button>
                    </TableActions>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
        <Pagination page={page} pageCount={Math.max(1, Math.ceil(total / PAGE_SIZE))} onChange={setPage} />
      </TableCard>

      <CashCountDetailDialog
        count={selected}
        currency={currency}
        maybeLatest={selected ? maybeLatest(selected) : true}
        onClose={() => setSelected(null)}
        onChanged={(updated) => {
          setSelected(updated);
          void load();
        }}
      />
    </div>
  );
}
