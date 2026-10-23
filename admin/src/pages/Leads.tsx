import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Download, Inbox, Plus } from 'lucide-react';
import {
  Alert, Badge, Button, Input, PageHeader, Pagination, Select, Skeleton, Table, TableBody, TableCard, TableCell, TableEmpty, TableHead, TableHeaderCell, TableRow, Toggle,
} from '@clinic/ui';
import * as leadsApi from '../api/leads';
import { LEAD_SOURCES, LEAD_STATUSES, type DueLead, type LeadList, type LeadQuery } from '../api/leads';
import { isApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';
import LeadStatusBadge from '../components/leads/LeadStatusBadge';
import { dateLocale } from '@clinic/ui/date-locale';

const saveBlob = (blob: Blob, name: string) => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
};

/** The filters live in the address, so a copied link (or an overview tile) opens exactly this view. */
const queryFrom = (params: URLSearchParams): LeadQuery => ({
  q: params.get('q') ?? '',
  status: (params.get('status') ?? '') as LeadQuery['status'],
  source: (params.get('source') ?? '') as LeadQuery['source'],
  assigned: params.get('assigned') ?? '',
  review: params.get('review') === 'true',
  specialty: params.get('specialty') ?? '',
  page: Number(params.get('page') ?? 1) || 1,
});

/**
 * 028 US12 (contracts/ui.md *Leads*): search, filters (status, source, assigned, review flag) kept in the address, the table,
 * a notice for leads about to be anonymised, *New lead* (2 clicks) and *Export* (owners; a fresh code is asked for first).
 */
export default function Leads() {
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const query = queryFrom(params);
  const [draft, setDraft] = useState(query);
  const [data, setData] = useState<LeadList | null>(null);
  const [due, setDue] = useState<DueLead[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const key = params.toString();

  useEffect(() => {
    setDraft(queryFrom(new URLSearchParams(key)));
  }, [key]);

  const load = useCallback(async () => {
    try {
      setData(await leadsApi.list(queryFrom(new URLSearchParams(key))));
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }));
    }
  }, [key, t]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    leadsApi
      .due()
      .then(setDue)
      .catch(() => setDue([]));
  }, []);

  const write = (next: LeadQuery) => {
    const out = new URLSearchParams();
    for (const [name, value] of Object.entries(next)) if (value !== undefined && value !== '' && value !== false && !(name === 'page' && value === 1)) out.set(name, String(value));
    setParams(out);
  };

  const apply = (event: FormEvent) => {
    event.preventDefault();
    write({ ...draft, page: 1 });
  };

  const exportFile = async () => {
    setExporting(true);
    try {
      saveBlob(await leadsApi.exportCsv(query), 'leads.csv');
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }));
    } finally {
      setExporting(false);
    }
  };

  const pageCount = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1;
  const filtered = !!(query.q || query.status || query.source || query.assigned || query.review || query.specialty);
  const when = (iso: string) => new Date(iso).toLocaleDateString(dateLocale(i18n.language));
  const specialtyName = (s: { name: string; name_ar: string } | null) => (s ? (i18n.language === 'ar' ? s.name_ar : s.name) : '—');

  return (
    <>
      <PageHeader
        title={t('leads.title')}
        subtitle={t('leads.subtitle')}
        actions={
          <>
            {can('leads:export') && (
              <Button variant="secondary" onClick={() => void exportFile()} isLoading={exporting}>
                <Download className="h-4 w-4" aria-hidden="true" />
                {t('leads.export')}
              </Button>
            )}
            {can('leads:write') && (
              <Link to="/leads/new" className="inline-flex">
                <Button type="button">
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  {t('leads.new')}
                </Button>
              </Link>
            )}
          </>
        }
      />
      {due.length > 0 && (
        <Alert variant="warning" className="mb-ds-4">
          <div data-testid="due-notice">
          <AlertTriangle className="me-ds-2 inline h-4 w-4" aria-hidden="true" />
          {t('leads.due_notice', { count: due.length })}
          <ul className="mt-ds-2 list-disc ps-ds-5 text-sm">
            {due.slice(0, 5).map((lead) => (
              <li key={lead.id}>
                <Link to={`/leads/${lead.id}`} className="text-primary hover:underline">
                  {lead.name || lead.clinic_name || lead.id.slice(0, 8)}
                </Link>{' '}
                - {t('leads.due_on', { date: when(lead.due_at) })}
              </li>
            ))}
          </ul>
          </div>
        </Alert>
      )}
      <form onSubmit={apply} className="mb-ds-5 grid grid-cols-1 gap-ds-4 sm:grid-cols-2 lg:grid-cols-5" noValidate>
        <Input name="q" label={t('leads.search')} hint={t('leads.search_hint')} value={draft.q ?? ''} onChange={(e) => setDraft({ ...draft, q: e.target.value })} />
        <Select
          name="status"
          label={t('leads.status')}
          placeholder={t('leads.all')}
          value={draft.status ?? ''}
          options={LEAD_STATUSES.map((value) => ({ value, label: t(`leads.statuses.${value}`) }))}
          onChange={(e) => setDraft({ ...draft, status: e.target.value as LeadQuery['status'] })}
        />
        <Select
          name="source"
          label={t('leads.source')}
          placeholder={t('leads.all')}
          value={draft.source ?? ''}
          options={LEAD_SOURCES.map((value) => ({ value, label: t(`leads.sources.${value}`) }))}
          onChange={(e) => setDraft({ ...draft, source: e.target.value as LeadQuery['source'] })}
        />
        <Select
          name="assigned"
          label={t('leads.assigned')}
          placeholder={t('leads.all')}
          value={draft.assigned ?? ''}
          options={[{ value: 'me', label: t('leads.assigned_me') }, { value: 'unassigned', label: t('leads.unassigned') }]}
          onChange={(e) => setDraft({ ...draft, assigned: e.target.value })}
        />
        <div className="flex flex-col justify-end gap-ds-2">
          <Toggle name="review" label={t('leads.review_only')} checked={draft.review === true} onChange={(on) => setDraft({ ...draft, review: on })} />
          <div className="flex gap-ds-2">
            <Button type="submit">{t('tenants.apply')}</Button>
            <Button type="button" variant="secondary" disabled={!filtered} onClick={() => setParams(new URLSearchParams())}>
              {t('tenants.reset')}
            </Button>
          </div>
        </div>
      </form>
      {error && (
        <Alert variant="error" className="mb-ds-4">
          {error}
        </Alert>
      )}
      <TableCard
        title={data ? t('leads.total', { count: data.total }) : undefined}
        footer={data && data.total > 0 ? <Pagination page={data.page} pageCount={pageCount} onChange={(page) => write({ ...query, page })} /> : undefined}
      >
        <Table>
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('leads.lead')}</TableHeaderCell>
              <TableHeaderCell>{t('leads.source')}</TableHeaderCell>
              <TableHeaderCell>{t('leads.status')}</TableHeaderCell>
              <TableHeaderCell>{t('leads.interest')}</TableHeaderCell>
              <TableHeaderCell>{t('leads.assigned')}</TableHeaderCell>
              <TableHeaderCell>{t('leads.last_activity')}</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {data === null && !error && (
              <TableRow>
                <TableCell colSpan={6}>
                  <Skeleton className="h-6 w-full" />
                </TableCell>
              </TableRow>
            )}
            {data?.items.length === 0 && <TableEmpty colSpan={6} message={t('leads.empty')} icon={<Inbox />} />}
            {data?.items.map((row) => (
              <TableRow key={row.id} data-testid={`lead-${row.id}`}>
                <TableCell>
                  <Link to={`/leads/${row.id}`} className="font-medium text-primary hover:underline">
                    {row.erased ? t('leads.erased') : row.name || row.clinic_name || row.email || row.phone || row.id.slice(0, 8)}
                  </Link>
                  <div className="text-sm text-text-faint">
                    {row.clinic_name && row.name ? `${row.clinic_name} · ` : ''}
                    <span dir="ltr">{row.email ?? row.phone ?? ''}</span>
                  </div>
                  {row.review_flag && <Badge variant="warning">{t('leads.review')}</Badge>}
                </TableCell>
                <TableCell>{t(`leads.sources.${row.source}`)}</TableCell>
                <TableCell>
                  <LeadStatusBadge status={row.status} />
                </TableCell>
                <TableCell className="text-sm text-text-secondary">{row.specialty ? specialtyName(row.specialty) : row.requested_specialty_text || '—'}</TableCell>
                <TableCell>{row.assigned_name ?? '—'}</TableCell>
                <TableCell className="whitespace-nowrap text-text-secondary">{when(row.last_activity_at)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableCard>
    </>
  );
}
