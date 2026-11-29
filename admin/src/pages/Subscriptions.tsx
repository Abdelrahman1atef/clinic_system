import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Alert, Badge, Button, Input, PageHeader, Pagination, Select, Skeleton, Table, TableBody, TableCard, TableCell, TableEmpty, TableHead, TableHeaderCell, TableRow, Toggle,
} from '@clinic/ui';
import * as billingApi from '../api/billing';
import { isApiError } from '../api/client';
import { SUBSCRIPTION_BADGE, day, nameOf, sar } from '../components/billing/format';

const queryFrom = (params: URLSearchParams): billingApi.SubscriptionQuery => ({
  q: params.get('q') ?? '',
  status: (params.get('status') ?? '') as billingApi.SubscriptionQuery['status'],
  method: (params.get('method') ?? '') as billingApi.SubscriptionQuery['method'],
  dunning: params.get('dunning') === 'true',
  page: Number(params.get('page') ?? 1) || 1,
});

/**
 * 032 (MVP v1.27 §25 part 3, contracts/ui.md *Subscriptions*): every clinic's subscription — status, plan, cycle, method,
 * the next renewal and, in dunning, the retry count — filtered in the address; a row opens its detail.
 */
export default function Subscriptions() {
  const { t, i18n } = useTranslation();
  const [params, setParams] = useSearchParams();
  const key = params.toString();
  const query = queryFrom(params);
  const [draft, setDraft] = useState(query);
  const [data, setData] = useState<billingApi.Page<billingApi.SubscriptionRow> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const lang = i18n.language;

  useEffect(() => setDraft(queryFrom(new URLSearchParams(key))), [key]);

  const load = useCallback(async () => {
    try {
      setData(await billingApi.subscriptions(queryFrom(new URLSearchParams(key))));
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }));
    }
  }, [key, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const write = (next: billingApi.SubscriptionQuery) => {
    const out = new URLSearchParams();
    for (const [name, value] of Object.entries(next)) if (value !== undefined && value !== '' && value !== false && !(name === 'page' && value === 1)) out.set(name, String(value));
    setParams(out);
  };
  const apply = (event: FormEvent) => {
    event.preventDefault();
    write({ ...draft, page: 1 });
  };

  return (
    <>
      <PageHeader title={t('billing.subscriptions_title')} subtitle={t('billing.subscriptions_subtitle')} />
      {error && <Alert variant="error" className="mb-ds-4">{error}</Alert>}
      <form onSubmit={apply} className="mb-ds-4 grid grid-cols-1 items-end gap-ds-3 md:grid-cols-5" role="search">
        <Input name="q" label={t('billing.search_clinic')} value={draft.q ?? ''} onChange={(e) => setDraft({ ...draft, q: e.target.value })} />
        <Select
          name="status"
          label={t('billing.status')}
          value={draft.status ?? ''}
          onChange={(e) => setDraft({ ...draft, status: e.target.value as billingApi.SubscriptionQuery['status'] })}
          options={[{ value: '', label: t('billing.any') }, ...billingApi.SUBSCRIPTION_STATUSES.map((s) => ({ value: s, label: t(`billing.subscription_status.${s}`) }))]}
        />
        <Select
          name="method"
          label={t('billing.method')}
          value={draft.method ?? ''}
          onChange={(e) => setDraft({ ...draft, method: e.target.value as billingApi.SubscriptionQuery['method'] })}
          options={[{ value: '', label: t('billing.any') }, { value: 'card', label: t('billing.methods.card') }, { value: 'bank_transfer', label: t('billing.methods.bank_transfer') }]}
        />
        <Toggle name="dunning" label={t('billing.dunning_only')} checked={!!draft.dunning} onChange={(checked) => setDraft({ ...draft, dunning: checked })} />
        <Button type="submit">{t('billing.apply')}</Button>
      </form>
      {!data ? (
        !error && <Skeleton />
      ) : (
        <TableCard
          footer={
            data.total > billingApi.PAGE_SIZE ? (
              <Pagination page={query.page ?? 1} pageCount={Math.ceil(data.total / billingApi.PAGE_SIZE)} onChange={(page) => write({ ...query, page })} />
            ) : undefined
          }
        >
          <Table rowOffset={((query.page ?? 1) - 1) * billingApi.PAGE_SIZE}>
            <TableHead>
              <TableRow>
                <TableHeaderCell>{t('billing.clinic')}</TableHeaderCell>
                <TableHeaderCell>{t('billing.plan')}</TableHeaderCell>
                <TableHeaderCell>{t('billing.status')}</TableHeaderCell>
                <TableHeaderCell>{t('billing.method')}</TableHeaderCell>
                <TableHeaderCell>{t('billing.renews')}</TableHeaderCell>
                <TableHeaderCell align="end">{t('billing.mrr')}</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {data.items.length === 0 ? (
                <TableEmpty colSpan={6} message={t('billing.no_subscriptions')} />
              ) : (
                data.items.map((row) => (
                  <TableRow openOnClick key={row.id}>
                    <TableCell>
                      <Link data-row-details to={`/subscriptions/${row.id}`} className="font-medium text-primary hover:underline">
                        {nameOf(row.organization, lang)}
                      </Link>
                    </TableCell>
                    <TableCell>
                      {nameOf(row.plan, lang)} · {t(`billing.cycles.${row.cycle}`)}
                    </TableCell>
                    <TableCell>
                      <Badge variant={SUBSCRIPTION_BADGE[row.status]}>{t(`billing.subscription_status.${row.status}`)}</Badge>
                      {row.status === 'past_due' && <span className="ms-ds-2 text-sm text-text-secondary">{t('billing.retries', { count: row.retry_count })}</span>}
                    </TableCell>
                    <TableCell>{t(`billing.methods.${row.method}`)}</TableCell>
                    <TableCell>{row.cancel_at_period_end ? t('billing.ends', { date: day(row.current_period_end, lang) }) : day(row.current_period_end, lang)}</TableCell>
                    <TableCell align="end">{sar(row.mrr, lang)}</TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </TableCard>
      )}
    </>
  );
}
