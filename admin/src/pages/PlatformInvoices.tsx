import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert, Badge, Button, PageHeader, Pagination, Select, Skeleton, Table, TableBody, TableCard, TableCell, TableEmpty, TableHead, TableHeaderCell, TableRow } from '@clinic/ui';
import * as billingApi from '../api/billing';
import { isApiError } from '../api/client';
import { EINVOICE_BADGE, INVOICE_BADGE, day, nameOf, sar } from '../components/billing/format';

const queryFrom = (params: URLSearchParams): billingApi.InvoiceQuery => ({
  status: (params.get('status') ?? '') as billingApi.InvoiceQuery['status'],
  einvoice_status: (params.get('einvoice_status') ?? '') as billingApi.InvoiceQuery['einvoice_status'],
  organization_id: params.get('organization_id') ?? undefined,
  page: Number(params.get('page') ?? 1) || 1,
});

/**
 * 032 (MVP v1.27 §25 rules B15–B19; contracts/ui.md *Platform invoices*): every tax invoice the platform issued — status,
 * e-invoice status (pending and rejected ones surface here) — filtered in the address; a row opens the invoice.
 */
export default function PlatformInvoices() {
  const { t, i18n } = useTranslation();
  const [params, setParams] = useSearchParams();
  const key = params.toString();
  const query = queryFrom(params);
  const [draft, setDraft] = useState(query);
  const [data, setData] = useState<billingApi.Page<billingApi.InvoiceRow> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const lang = i18n.language;

  useEffect(() => setDraft(queryFrom(new URLSearchParams(key))), [key]);

  const load = useCallback(async () => {
    try {
      setData(await billingApi.invoices(queryFrom(new URLSearchParams(key))));
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }));
    }
  }, [key, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const write = (next: billingApi.InvoiceQuery) => {
    const out = new URLSearchParams();
    for (const [name, value] of Object.entries(next)) if (value !== undefined && value !== '' && !(name === 'page' && value === 1)) out.set(name, String(value));
    setParams(out);
  };
  const apply = (event: FormEvent) => {
    event.preventDefault();
    write({ ...draft, page: 1 });
  };

  return (
    <>
      <PageHeader title={t('billing.invoices_title')} subtitle={t('billing.invoices_subtitle')} />
      {error && <Alert variant="error" className="mb-ds-4">{error}</Alert>}
      <form onSubmit={apply} className="mb-ds-4 grid grid-cols-1 items-end gap-ds-3 md:grid-cols-3" role="search">
        <Select
          name="status"
          label={t('billing.status')}
          value={draft.status ?? ''}
          onChange={(e) => setDraft({ ...draft, status: e.target.value as billingApi.InvoiceQuery['status'] })}
          options={[{ value: '', label: t('billing.any') }, ...billingApi.INVOICE_STATUSES.map((s) => ({ value: s, label: t(`billing.invoice_status.${s}`) }))]}
        />
        <Select
          name="einvoice_status"
          label={t('billing.einvoice')}
          value={draft.einvoice_status ?? ''}
          onChange={(e) => setDraft({ ...draft, einvoice_status: e.target.value as billingApi.InvoiceQuery['einvoice_status'] })}
          options={[{ value: '', label: t('billing.any') }, ...billingApi.EINVOICE_STATUSES.map((s) => ({ value: s, label: t(`billing.einvoice_status.${s}`) }))]}
        />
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
                <TableHeaderCell>{t('billing.number')}</TableHeaderCell>
                <TableHeaderCell>{t('billing.clinic')}</TableHeaderCell>
                <TableHeaderCell>{t('billing.issued')}</TableHeaderCell>
                <TableHeaderCell>{t('billing.due')}</TableHeaderCell>
                <TableHeaderCell>{t('billing.status')}</TableHeaderCell>
                <TableHeaderCell>{t('billing.einvoice')}</TableHeaderCell>
                <TableHeaderCell align="end">{t('billing.total')}</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {data.items.length === 0 ? (
                <TableEmpty colSpan={7} message={t('billing.no_invoices')} />
              ) : (
                data.items.map((row) => (
                  <TableRow openOnClick key={row.id}>
                    <TableCell>
                      <Link data-row-details to={`/platform-invoices/${row.id}`} className="font-medium text-primary hover:underline">
                        {row.number ?? t('billing.draft')}
                      </Link>
                    </TableCell>
                    <TableCell>{nameOf(row.organization, lang)}</TableCell>
                    <TableCell>{day(row.issue_date, lang)}</TableCell>
                    <TableCell>{day(row.due_date, lang)}</TableCell>
                    <TableCell>
                      <Badge variant={INVOICE_BADGE[row.status]}>{t(`billing.invoice_status.${row.status}`)}</Badge>
                    </TableCell>
                    <TableCell>{row.einvoice_status ? <Badge variant={EINVOICE_BADGE[row.einvoice_status]}>{t(`billing.einvoice_status.${row.einvoice_status}`)}</Badge> : '—'}</TableCell>
                    <TableCell align="end">{sar(row.total, lang)}</TableCell>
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
