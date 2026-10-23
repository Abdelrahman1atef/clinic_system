import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Download, Inbox, Plus } from 'lucide-react';
import {
  Alert, Button, Input, PageHeader, Pagination, Select, Skeleton, Table, TableBody, TableCard, TableCell, TableEmpty, TableHead, TableHeaderCell, TableRow,
} from '@clinic/ui';
import * as tenantsApi from '../api/tenants';
import type { TenantList, TenantQuery, TenantStatus, TenantType } from '../api/tenants';
import { isApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';
import StatusBadge from '../components/StatusBadge';
import { dateLocale } from '@clinic/ui/date-locale';

const STATUSES: TenantStatus[] = ['trialing', 'active', 'past_due', 'suspended', 'cancelled', 'deleted'];
const TYPES: TenantType[] = ['dental_clinic', 'clinic', 'medical_center', 'hospital', 'group'];

const saveBlob = (blob: Blob, name: string) => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
};

/** The filters live in the address, so a tile on the overview (or a copied link) opens exactly this view. */
const queryFrom = (params: URLSearchParams): TenantQuery => ({
  q: params.get('q') ?? '',
  status: (params.get('status') ?? '') as TenantQuery['status'],
  type: (params.get('type') ?? '') as TenantQuery['type'],
  country: params.get('country') ?? '',
  page: Number(params.get('page') ?? 1) || 1,
});

/** Clinics (contracts/ui.md): search, filters, the table with usage figures, paging, *Export CSV* for the roles that may. */
export default function Tenants() {
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const query = queryFrom(params);
  const [draft, setDraft] = useState(query);
  const [data, setData] = useState<TenantList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const number = new Intl.NumberFormat(i18n.language);
  const key = params.toString();

  useEffect(() => {
    setDraft(queryFrom(new URLSearchParams(key)));
  }, [key]);

  const load = useCallback(async () => {
    try {
      setData(await tenantsApi.list(queryFrom(new URLSearchParams(key))));
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }));
    }
  }, [key, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const write = (next: TenantQuery) => {
    const out = new URLSearchParams();
    for (const [name, value] of Object.entries(next)) if (value !== undefined && value !== '' && !(name === 'page' && value === 1)) out.set(name, String(value));
    setParams(out);
  };

  const apply = (event: FormEvent) => {
    event.preventDefault();
    write({ ...draft, page: 1 });
  };

  const exportFile = async () => {
    setExporting(true);
    try {
      saveBlob(await tenantsApi.exportCsv(query), 'clinics.csv');
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }));
    } finally {
      setExporting(false);
    }
  };

  const pageCount = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1;
  const filtered = !!(query.q || query.status || query.type || query.country);
  const when = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(dateLocale(i18n.language)) : t('tenants.never'));
  const bytes = (value: number) => (value >= 1_048_576 ? `${number.format(Math.round(value / 1_048_576))} MB` : `${number.format(Math.round(value / 1024))} KB`);

  return (
    <>
      <PageHeader
        title={t('tenants.title')}
        actions={
          <>
            {can('tenants:export') && (
              <Button variant="secondary" onClick={() => void exportFile()} isLoading={exporting}>
                <Download className="h-4 w-4" aria-hidden="true" />
                {t('tenants.export')}
              </Button>
            )}
            {can('tenants:create') && (
              <Link to="/tenants/new" className="inline-flex">
                <Button type="button">
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  {t('tenants.new')}
                </Button>
              </Link>
            )}
          </>
        }
      />
      <form onSubmit={apply} className="mb-ds-5 grid grid-cols-1 gap-ds-4 sm:grid-cols-2 lg:grid-cols-5" noValidate>
        <Input name="q" label={t('tenants.search')} hint={t('tenants.search_hint')} value={draft.q ?? ''} onChange={(e) => setDraft({ ...draft, q: e.target.value })} />
        <Select
          name="status"
          label={t('tenants.status')}
          placeholder={t('tenants.all')}
          value={draft.status ?? ''}
          options={STATUSES.map((value) => ({ value, label: t(`statuses.${value}`) }))}
          onChange={(e) => setDraft({ ...draft, status: e.target.value as TenantQuery['status'] })}
        />
        <Select
          name="type"
          label={t('tenants.type')}
          placeholder={t('tenants.all')}
          value={draft.type ?? ''}
          options={TYPES.map((value) => ({ value, label: t(`types.${value}`) }))}
          onChange={(e) => setDraft({ ...draft, type: e.target.value as TenantQuery['type'] })}
        />
        <Input name="country" label={t('tenants.country')} maxLength={2} value={draft.country ?? ''} onChange={(e) => setDraft({ ...draft, country: e.target.value.toUpperCase() })} dir="ltr" />
        <div className="flex items-end gap-ds-2">
          <Button type="submit">{t('tenants.apply')}</Button>
          <Button type="button" variant="secondary" disabled={!filtered} onClick={() => setParams(new URLSearchParams())}>
            {t('tenants.reset')}
          </Button>
        </div>
      </form>
      {error && (
        <Alert variant="error" className="mb-ds-4">
          {error}
        </Alert>
      )}
      <TableCard
        title={data ? t('tenants.total', { count: data.total }) : undefined}
        footer={data && data.total > 0 ? <Pagination page={data.page} pageCount={pageCount} onChange={(page) => write({ ...query, page })} /> : undefined}
      >
        <Table>
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('tenants.clinic')}</TableHeaderCell>
              <TableHeaderCell>{t('tenants.type')}</TableHeaderCell>
              <TableHeaderCell>{t('tenants.country')}</TableHeaderCell>
              <TableHeaderCell>{t('tenants.status')}</TableHeaderCell>
              <TableHeaderCell align="end">{t('tenants.branches')}</TableHeaderCell>
              <TableHeaderCell align="end">{t('tenants.active_users')}</TableHeaderCell>
              <TableHeaderCell align="end">{t('tenants.patients')}</TableHeaderCell>
              <TableHeaderCell align="end">{t('tenants.messages_month')}</TableHeaderCell>
              <TableHeaderCell align="end">{t('tenants.storage')}</TableHeaderCell>
              <TableHeaderCell>{t('tenants.created')}</TableHeaderCell>
              <TableHeaderCell>{t('tenants.last_activity')}</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {data === null && !error && (
              <TableRow>
                <TableCell colSpan={11}>
                  <Skeleton className="h-6 w-full" />
                </TableCell>
              </TableRow>
            )}
            {data?.items.length === 0 && <TableEmpty colSpan={11} message={t('tenants.empty')} icon={<Inbox />} />}
            {data?.items.map((row) => (
              <TableRow key={row.id}>
                <TableCell>
                  <Link to={`/tenants/${row.id}`} className="font-medium text-primary hover:underline">
                    {i18n.language === 'ar' && row.name_ar ? row.name_ar : row.name}
                  </Link>
                  <div dir="ltr" className="text-sm text-text-faint">
                    {row.slug}
                  </div>
                </TableCell>
                <TableCell>{t(`types.${row.type}`)}</TableCell>
                <TableCell>{row.country}</TableCell>
                <TableCell>
                  <StatusBadge status={row.status} />
                </TableCell>
                <TableCell align="end">{number.format(row.branches)}</TableCell>
                <TableCell align="end">{number.format(row.active_users)}</TableCell>
                <TableCell align="end">{number.format(row.patients)}</TableCell>
                <TableCell align="end">{number.format(row.messages_month)}</TableCell>
                <TableCell align="end">
                  <span dir="ltr">{bytes(row.storage_bytes)}</span>
                </TableCell>
                <TableCell className="whitespace-nowrap text-text-secondary">{when(row.created_at)}</TableCell>
                <TableCell className="whitespace-nowrap text-text-secondary">{when(row.last_activity_at)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableCard>
    </>
  );
}
