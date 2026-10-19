import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Download } from 'lucide-react';
import { Alert, Button, Input, PageHeader, Select, Skeleton, StatCard, StatsGrid, Table, TableBody, TableCard, TableCell, TableEmpty, TableHead, TableHeaderCell, TableRow } from '@clinic/ui';
import * as billingApi from '../api/billing';
import * as plansApi from '../api/plans';
import { isApiError } from '../api/client';
import { nameOf, sar } from '../components/billing/format';

const saveBlob = (blob: Blob, name: string) => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
};

const queryFrom = (params: URLSearchParams) => ({ from: params.get('from') ?? '', to: params.get('to') ?? '', plan: params.get('plan') ?? '' });

/**
 * 032 US7 (MVP v1.27 §25 rule B20; research R11; contracts/ui.md *Revenue*): the latest month's MRR, ARR, ARPA, paying
 * clinics, net new MRR and trial conversion as figure cards; every month's flows and churn in a table with what was
 * invoiced next to it (reconciliation); MRR by plan; a CSV of the months. Filters (months, plan) live in the address.
 */
export default function Revenue() {
  const { t, i18n } = useTranslation();
  const [params, setParams] = useSearchParams();
  const key = params.toString();
  const [draft, setDraft] = useState(queryFrom(params));
  const [data, setData] = useState<billingApi.RevenueReport | null>(null);
  const [plans, setPlans] = useState<plansApi.Plan[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const lang = i18n.language;

  useEffect(() => setDraft(queryFrom(new URLSearchParams(key))), [key]);
  useEffect(() => {
    plansApi.list().then(setPlans).catch(() => setPlans([]));
  }, []);

  const load = useCallback(async () => {
    try {
      setData(await billingApi.revenue(queryFrom(new URLSearchParams(key))));
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }));
    }
  }, [key, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const apply = (event: FormEvent) => {
    event.preventDefault();
    const out = new URLSearchParams();
    for (const [name, value] of Object.entries(draft)) if (value) out.set(name, value);
    setParams(out);
  };

  const exportFile = async () => {
    setExporting(true);
    try {
      saveBlob(await billingApi.revenueCsv(queryFrom(params)), 'revenue.csv');
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }));
    } finally {
      setExporting(false);
    }
  };

  const pct = (value: number | null) => (value === null ? '—' : new Intl.NumberFormat(lang === 'ar' ? 'ar-SA' : 'en-GB', { style: 'percent', maximumFractionDigits: 1 }).format(value));
  const latest = data?.months[data.months.length - 1];

  return (
    <>
      <PageHeader
        title={t('revenue.title')}
        subtitle={t('revenue.subtitle')}
        actions={
          <Button variant="secondary" onClick={() => void exportFile()} isLoading={exporting}>
            <Download className="h-4 w-4" aria-hidden="true" />
            {t('revenue.export')}
          </Button>
        }
      />
      {error && <Alert variant="error" className="mb-ds-4">{error}</Alert>}
      <form onSubmit={apply} className="mb-ds-4 grid grid-cols-1 items-end gap-ds-3 md:grid-cols-4" role="search">
        <Input name="from" type="month" label={t('revenue.from')} value={draft.from} onChange={(e) => setDraft({ ...draft, from: e.target.value })} />
        <Input name="to" type="month" label={t('revenue.to')} value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })} />
        <Select
          name="plan"
          label={t('revenue.plan')}
          value={draft.plan}
          onChange={(e) => setDraft({ ...draft, plan: e.target.value })}
          options={[{ value: '', label: t('revenue.all_plans') }, ...plans.map((p) => ({ value: p.id, label: nameOf(p, lang) }))]}
        />
        <Button type="submit">{t('revenue.apply')}</Button>
      </form>
      {!data ? (
        !error && <Skeleton />
      ) : (
        <div className="flex flex-col gap-ds-5">
          {latest && (
            <StatsGrid>
              <StatCard label={t('revenue.mrr')} value={sar(latest.mrr, lang)} />
              <StatCard label={t('revenue.arr')} value={sar(latest.arr, lang)} />
              <StatCard label={t('revenue.arpa')} value={sar(latest.arpa, lang)} />
              <StatCard label={t('revenue.paying')} value={String(latest.paying)} />
              <StatCard label={t('revenue.net_new')} value={sar(latest.net_new, lang)} />
              <StatCard label={t('revenue.trial_conversion')} value={pct(latest.trial_conversion)} />
            </StatsGrid>
          )}
          <TableCard title={t('revenue.title')}>
            <Table>
              <TableHead>
                <TableRow>
                  <TableHeaderCell>{t('revenue.month')}</TableHeaderCell>
                  <TableHeaderCell align="end">{t('revenue.mrr')}</TableHeaderCell>
                  <TableHeaderCell align="end">{t('revenue.new')}</TableHeaderCell>
                  <TableHeaderCell align="end">{t('revenue.expansion')}</TableHeaderCell>
                  <TableHeaderCell align="end">{t('revenue.contraction')}</TableHeaderCell>
                  <TableHeaderCell align="end">{t('revenue.churn')}</TableHeaderCell>
                  <TableHeaderCell align="end">{t('revenue.reactivation')}</TableHeaderCell>
                  <TableHeaderCell align="end">{t('revenue.net_new')}</TableHeaderCell>
                  <TableHeaderCell align="end">{t('revenue.logo_churn')}</TableHeaderCell>
                  <TableHeaderCell align="end">{t('revenue.revenue_churn')}</TableHeaderCell>
                  <TableHeaderCell align="end">{t('revenue.trials')}</TableHeaderCell>
                  <TableHeaderCell align="end">{t('revenue.invoiced')}</TableHeaderCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {data.months.length === 0 ? (
                  <TableEmpty colSpan={12} message={t('revenue.no_data')} />
                ) : (
                  data.months.map((m) => (
                    <TableRow key={m.month}>
                      <TableCell>{m.month}</TableCell>
                      <TableCell align="end">{sar(m.mrr, lang)}</TableCell>
                      <TableCell align="end">{sar(m.new, lang)}</TableCell>
                      <TableCell align="end">{sar(m.expansion, lang)}</TableCell>
                      <TableCell align="end">{sar(m.contraction, lang)}</TableCell>
                      <TableCell align="end">{sar(m.churn, lang)}</TableCell>
                      <TableCell align="end">{sar(m.reactivation, lang)}</TableCell>
                      <TableCell align="end">{sar(m.net_new, lang)}</TableCell>
                      <TableCell align="end">{pct(m.logo_churn)}</TableCell>
                      <TableCell align="end">{pct(m.revenue_churn)}</TableCell>
                      <TableCell align="end">
                        {m.trials_ended} / {m.trials_converted}
                      </TableCell>
                      <TableCell align="end">{sar(m.invoiced, lang)}</TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </TableCard>
          <p className="text-sm text-text-secondary">{t('revenue.reconciliation_note')}</p>
          <TableCard title={t('revenue.by_plan')}>
            <Table>
              <TableBody>
                {data.by_plan.length === 0 ? (
                  <TableEmpty colSpan={3} message={t('revenue.no_data')} />
                ) : (
                  data.by_plan.map((row) => (
                    <TableRow key={row.plan.id}>
                      <TableCell>{nameOf(row.plan, lang)}</TableCell>
                      <TableCell align="end">{row.paying}</TableCell>
                      <TableCell align="end">{sar(row.mrr, lang)}</TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </TableCard>
        </div>
      )}
    </>
  );
}
