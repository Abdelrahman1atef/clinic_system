import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Inbox, Wallet } from 'lucide-react';
import * as billingApi from '../api/billing';
import { isApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { usePermissions } from '../hooks/usePermissions';
import { addMonths, localToday } from '../utils/date';
import { formatMoney } from '../utils/money';
import { lineDescription, personName } from '../components/billing/status';
import {
  Alert, FilterBar, FilterBarItem, Input, PageHeader, SegmentedControl, Select, Skeleton, StatCard, StatsGrid, Table, TableBody, TableCard, TableCell, TableEmpty, TableHead, TableHeaderCell, TableRow,
} from '../components/ui';

type Period = 'this_month' | 'last_month' | 'custom';

const monthRange = (today: string, offset: number) => {
  const first = `${addMonths(`${today.slice(0, 8)}01`, offset).slice(0, 8)}01`;
  const last = new Date(Date.UTC(Number(first.slice(0, 4)), Number(first.slice(5, 7)), 0)).getUTCDate();
  return { from: first, to: offset === 0 ? today : `${first.slice(0, 8)}${String(last).padStart(2, '0')}` };
};

/**
 * 022 US10 (contracts/ui.md *MyIncome*; MVP v1.17 §12 rule 23): billed (invoices by issue date) and collected (payments less
 * refunds by payment date) for a period, by day and by service. A doctor reads only their own; Owner, Admin and Accountant
 * pick a provider. 050 (MVP v1.48 §20): Income Read (was Invoices Read) — the doctor's (a) is their own, never the Receptionist.
 */
export default function MyIncome() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const { canFully } = usePermissions();
  const today = useMemo(() => localToday(), []);
  const everyone = canFully('income', 'read');
  const [period, setPeriod] = useState<Period>('this_month');
  const [custom, setCustom] = useState({ from: monthRange(today, 0).from, to: today });
  const [providerId, setProviderId] = useState('');
  const [providers, setProviders] = useState<billingApi.PersonRef[]>([]);
  const [data, setData] = useState<billingApi.ProviderIncome | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const range = period === 'custom' ? custom : monthRange(today, period === 'this_month' ? 0 : -1);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await billingApi.providerIncome({ provider_id: everyone ? providerId || undefined : undefined, from: range.from, to: range.to });
      setData(result);
      if (result.providers.length > 0) setProviders(result.providers);
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setLoading(false);
    }
  }, [everyone, providerId, range.from, range.to, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const money = (v: string) => formatMoney(v, data?.currency ?? user?.organization?.currency ?? 'SAR', i18n.language);

  return (
    <div>
      <PageHeader title={t('income.title')} icon={<Wallet />} subtitle={data?.provider ? personName(data.provider, i18n.language) : t('income.subtitle')} />
      {error && <Alert variant="error" className="mb-ds-4">{error}</Alert>}

      <FilterBar>
        {everyone && (
          <FilterBarItem>
            <Select
              name="income-provider"
              aria-label={t('income.provider')}
              value={providerId || data?.provider?.id || ''}
              onChange={(e) => setProviderId(e.target.value)}
              options={[{ value: '', label: t('income.choose_provider') }, ...providers.map((p) => ({ value: p.id, label: personName(p, i18n.language) }))]}
            />
          </FilterBarItem>
        )}
        <FilterBarItem>
          <SegmentedControl
            name="income-period"
            aria-label={t('income.period')}
            value={period}
            onChange={(v) => v && setPeriod(v)}
            options={[
              { value: 'this_month', label: t('income.this_month') },
              { value: 'last_month', label: t('income.last_month') },
              { value: 'custom', label: t('income.custom') },
            ]}
          />
        </FilterBarItem>
        {period === 'custom' && (
          <>
            <FilterBarItem>
              <Input name="income-from" type="date" dir="ltr" aria-label={t('invoice.from')} value={custom.from} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} />
            </FilterBarItem>
            <FilterBarItem>
              <Input name="income-to" type="date" dir="ltr" aria-label={t('invoice.to')} value={custom.to} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} />
            </FilterBarItem>
          </>
        )}
      </FilterBar>

      {loading && !data ? (
        <Skeleton />
      ) : !data ? null : !data.provider ? (
        <Alert variant="info">{t('income.choose_hint')}</Alert>
      ) : (
        <>
          <StatsGrid>
            <StatCard label={t('income.billed')} value={money(data.billed)} />
            {data.net_billed !== undefined && <StatCard label={t('settlement.net_billed')} value={money(data.net_billed)} />}
            <StatCard label={t('income.collected')} value={money(data.collected)} />
          </StatsGrid>

          <div className="grid grid-cols-1 gap-ds-4 md:grid-cols-2">
            <TableCard>
              <Table>
                <TableHead>
                  <TableRow>
                    <TableHeaderCell>{t('income.day')}</TableHeaderCell>
                    <TableHeaderCell>{t('income.billed')}</TableHeaderCell>
                    <TableHeaderCell>{t('income.collected')}</TableHeaderCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {data.by_day.length === 0 ? (
                    <TableEmpty message={t('income.empty')} colSpan={3} icon={<Inbox />} />
                  ) : (
                    data.by_day.map((d) => (
                      <TableRow key={d.date}>
                        <TableCell><span dir="ltr">{d.date}</span></TableCell>
                        <TableCell>{money(d.billed)}</TableCell>
                        <TableCell>{money(d.collected)}</TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </TableCard>
            <TableCard>
              <Table>
                <TableHead>
                  <TableRow>
                    <TableHeaderCell>{t('income.service')}</TableHeaderCell>
                    <TableHeaderCell>{t('income.quantity')}</TableHeaderCell>
                    <TableHeaderCell>{t('income.amount')}</TableHeaderCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {data.by_service.length === 0 ? (
                    <TableEmpty message={t('income.empty')} colSpan={3} icon={<Inbox />} />
                  ) : (
                    data.by_service.map((s) => (
                      <TableRow key={`${s.visit_category ?? ''}:${s.description}`}>
                        <TableCell>{lineDescription({ line_kind: s.visit_category ? 'consultation' : 'procedure', service_id: null, description: s.description }, s.visit_category, t)}</TableCell>
                        <TableCell>{s.quantity}</TableCell>
                        <TableCell>{money(s.amount)}</TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </TableCard>
          </div>
        </>
      )}
    </div>
  );
}
