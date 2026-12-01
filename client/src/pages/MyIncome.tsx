import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Download, Inbox, Wallet } from 'lucide-react';
import * as billingApi from '../api/billing';
import { isApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { usePermissions } from '../hooks/usePermissions';
import { addMonths, localToday } from '../utils/date';
import { formatMoney } from '../utils/money';
import { lineDescription, personName } from '../components/billing/status';
import { saveBlob } from '../utils/download';
import {
  Alert, BarChart, Button, Card, FilterBar, FilterBarItem, Input, PageHeader, Popover, SegmentedControl, Select, Skeleton, StatCard, StatsGrid, Table, TableBody, TableCard, TableCell, TableEmpty, TableHead, TableHeaderCell, TableRow,
} from '../components/ui';

type Period = 'this_day' | 'this_month' | 'last_month' | 'custom';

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
  const [period, setPeriod] = useState<Period>('this_day');
  const [custom, setCustom] = useState({ from: monthRange(today, 0).from, to: today });
  const [providerId, setProviderId] = useState('');
  const [providers, setProviders] = useState<billingApi.PersonRef[]>([]);
  const [data, setData] = useState<billingApi.ProviderIncome | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportFormat, setExportFormat] = useState<'csv' | 'xlsx'>('csv');
  const [exportBusy, setExportBusy] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const exportAnchor = useRef<HTMLButtonElement>(null);

  const range = period === 'custom'
    ? custom
    : period === 'this_day'
      ? { from: today, to: today }
      : monthRange(today, period === 'this_month' ? 0 : -1);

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
  const dailyChart = data?.by_day.map((row) => ({
    key: row.date,
    label: row.date,
    values: [Number(row.billed), Number(row.collected)],
  })) ?? [];
  const serviceChart = data?.by_service
    .slice()
    .sort((a, b) => Number(b.amount) - Number(a.amount))
    .slice(0, 8)
    .map((row, index) => ({
      key: `${row.visit_category ?? ''}:${row.description}:${index}`,
      label: lineDescription({ line_kind: row.visit_category ? 'consultation' : 'procedure', service_id: null, description: row.description }, row.visit_category, t),
      values: [Number(row.amount)],
    })) ?? [];
  const makeCsv = () => {
    if (!data?.provider) return null;
    const cell = (value: string | number) => {
      let text = String(value);
      if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
      return `"${text.replace(/"/g, '""')}"`;
    };
    const rows: (string | number)[][] = [
      [t('income.provider'), personName(data.provider, i18n.language)],
      [t('income.from'), data.from],
      [t('income.to'), data.to],
      [],
      [t('income.billed'), data.billed],
      ...(data.net_billed !== undefined ? [[t('settlement.net_billed'), data.net_billed] as (string | number)[]] : []),
      [t('income.collected'), data.collected],
      [],
      [t('income.day'), t('income.billed'), t('income.collected')],
      ...data.by_day.map((row) => [row.date, row.billed, row.collected]),
      [],
      [t('income.service'), t('income.quantity'), t('income.amount')],
      ...data.by_service.map((row) => [lineDescription({ line_kind: row.visit_category ? 'consultation' : 'procedure', service_id: null, description: row.description }, row.visit_category, t), row.quantity, row.amount]),
    ];
    return `\uFEFF${rows.map((row) => row.map(cell).join(',')).join('\r\n')}`;
  };
  const exportReport = async () => {
    if (!data?.provider) return;
    setExportBusy(true);
    setExportError(null);
    const baseName = `provider-income-${data.provider.id}-${data.from}-to-${data.to}`;
    try {
      const csv = makeCsv();
      if (!csv) return;
      if (exportFormat === 'csv') {
        saveBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `${baseName}.csv`);
      } else {
        const { buildXlsxFromCsv } = await import('../components/exchange/buildXlsx');
        await buildXlsxFromCsv(csv, `${baseName}.xlsx`, { rtl: i18n.language === 'ar' });
      }
      setExportOpen(false);
    } catch {
      setExportError(t('errors.unexpected'));
    } finally {
      setExportBusy(false);
    }
  };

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
              { value: 'this_day', label: t('income.this_day') },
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
        <FilterBarItem>
          <Button ref={exportAnchor} variant="secondary" disabled={loading || !data?.provider} onClick={() => { setExportError(null); setExportOpen((open) => !open); }}>
            <Download className="h-4 w-4" aria-hidden="true" />
            {t('exchange.export.title')}
          </Button>
          <Popover open={exportOpen} onClose={() => setExportOpen(false)} anchor={exportAnchor} label={t('exchange.export.title')}>
            <div className="flex min-w-[220px] flex-col gap-ds-3">
              {exportError && <Alert variant="error">{exportError}</Alert>}
              <Select
                name="income-export-format"
                label={t('exchange.export.format')}
                value={exportFormat}
                onChange={(event) => setExportFormat(event.target.value as 'csv' | 'xlsx')}
                options={[
                  { value: 'csv', label: t('exchange.export.format_csv') },
                  { value: 'xlsx', label: t('exchange.export.format_xlsx') },
                ]}
              />
              <Button onClick={() => void exportReport()} isLoading={exportBusy}>
                {t('exchange.export.download')}
              </Button>
            </div>
          </Popover>
        </FilterBarItem>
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

          <div className="mb-ds-4 grid grid-cols-1 gap-ds-4 lg:grid-cols-2">
            <Card title={t('income.trend')} aria-label={t('income.trend')}>
              <BarChart
                data={dailyChart}
                series={[
                  { name: t('income.billed'), token: 'chart-1' },
                  { name: t('income.collected'), token: 'chart-2' },
                ]}
                format={(value) => money(String(value))}
                ariaLabel={t('income.trend')}
                emptyLabel={t('income.empty')}
              />
            </Card>
            <Card title={t('income.by_service')} aria-label={t('income.by_service')}>
              <BarChart
                data={serviceChart}
                series={[{ name: t('income.amount'), token: 'chart-3' }]}
                orientation="horizontal"
                format={(value) => money(String(value))}
                ariaLabel={t('income.by_service')}
                emptyLabel={t('income.empty')}
              />
            </Card>
          </div>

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
