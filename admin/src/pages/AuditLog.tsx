import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Download, Inbox } from 'lucide-react';
import {
  Alert, Badge, Button, Input, PageHeader, Pagination, Select, Skeleton, Table, TableBody, TableCard, TableCell, TableEmpty, TableHead,
  TableHeaderCell, TableRow, type BadgeVariant,
} from '@clinic/ui';
import * as auditApi from '../api/audit';
import type { AuditEntry, AuditOutcome, AuditQuery } from '../api/audit';
import { isApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { dateLocale } from '@clinic/ui/date-locale';

const OUTCOME_VARIANT: Record<AuditOutcome, BadgeVariant> = { success: 'success', refused: 'warning', failed: 'danger' };

const FILTER_KEYS = ['action', 'outcome', 'from', 'to'] as const;

/** Saves a blob under a file name (the browser downloads it). */
const saveBlob = (blob: Blob, name: string) => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
};

/**
 * Audit log (contracts/ui.md): every platform request, newest first — filters by action, outcome and dates, a table
 * with the operator, the clinic, the reason and the address, and *Export* for owners (a step-up code first).
 */
export default function AuditLog() {
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const [draft, setDraft] = useState<Pick<AuditQuery, 'action' | 'outcome' | 'from' | 'to'>>({ action: '', outcome: '', from: '', to: '' });
  const [applied, setApplied] = useState<AuditQuery>({});
  const [page, setPage] = useState(1);
  const [data, setData] = useState<auditApi.AuditPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await auditApi.list({ ...applied, page }));
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }));
    }
  }, [applied, page, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const apply = (event: FormEvent) => {
    event.preventDefault();
    setPage(1);
    setApplied({ action: draft.action, outcome: draft.outcome, from: draft.from, to: draft.to });
  };

  const reset = () => {
    setDraft({ action: '', outcome: '', from: '', to: '' });
    setPage(1);
    setApplied({});
  };

  const exportFile = async () => {
    setExporting(true);
    try {
      saveBlob(await auditApi.exportCsv(applied), 'platform-audit-log.csv');
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }));
    } finally {
      setExporting(false);
    }
  };

  const pageCount = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1;
  const formatTime = (iso: string) => new Date(iso).toLocaleString(dateLocale(i18n.language));
  const entryAdmin = (entry: AuditEntry) => entry.admin?.name ?? t('audit.nobody');

  return (
    <>
      <PageHeader
        title={t('audit.title')}
        actions={
          can('audit:export') && (
            <Button variant="secondary" onClick={() => void exportFile()} isLoading={exporting}>
              <Download className="h-4 w-4" aria-hidden="true" />
              {t('audit.export')}
            </Button>
          )
        }
      />
      <form onSubmit={apply} className="mb-ds-5 grid grid-cols-1 gap-ds-4 sm:grid-cols-2 lg:grid-cols-5" noValidate>
        <Input name="action" label={t('audit.action')} hint={t('audit.action_hint')} value={draft.action ?? ''} onChange={(e) => setDraft({ ...draft, action: e.target.value })} dir="ltr" />
        <Select
          name="outcome"
          label={t('audit.outcome')}
          value={draft.outcome ?? ''}
          placeholder={t('audit.all')}
          options={(['success', 'refused', 'failed'] as const).map((value) => ({ value, label: t(`audit.outcomes.${value}`) }))}
          onChange={(e) => setDraft({ ...draft, outcome: e.target.value as AuditOutcome | '' })}
        />
        <Input type="date" name="from" label={t('audit.from')} value={draft.from ?? ''} onChange={(e) => setDraft({ ...draft, from: e.target.value })} />
        <Input type="date" name="to" label={t('audit.to')} value={draft.to ?? ''} onChange={(e) => setDraft({ ...draft, to: e.target.value })} />
        <div className="flex items-end gap-ds-2">
          <Button type="submit">{t('audit.apply')}</Button>
          <Button type="button" variant="secondary" onClick={reset} disabled={FILTER_KEYS.every((key) => !applied[key])}>
            {t('audit.reset')}
          </Button>
        </div>
      </form>
      {error && (
        <Alert variant="error" className="mb-ds-4">
          {error}
        </Alert>
      )}
      <TableCard
        footer={data && data.total > 0 ? <Pagination page={data.page} pageCount={pageCount} onChange={setPage} /> : undefined}
        title={data ? t('audit.total', { count: data.total }) : undefined}
      >
        <Table>
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('audit.time')}</TableHeaderCell>
              <TableHeaderCell>{t('audit.operator')}</TableHeaderCell>
              <TableHeaderCell>{t('audit.action')}</TableHeaderCell>
              <TableHeaderCell>{t('audit.outcome')}</TableHeaderCell>
              <TableHeaderCell>{t('audit.clinic')}</TableHeaderCell>
              <TableHeaderCell>{t('audit.reason')}</TableHeaderCell>
              <TableHeaderCell>{t('audit.address')}</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {data === null && !error && (
              <TableRow>
                <TableCell colSpan={7}>
                  <Skeleton className="h-6 w-full" />
                </TableCell>
              </TableRow>
            )}
            {data?.items.length === 0 && <TableEmpty colSpan={7} message={t('audit.empty')} icon={<Inbox />} />}
            {data?.items.map((entry) => (
              <TableRow key={entry.id}>
                <TableCell className="whitespace-nowrap tabular-nums text-text-secondary">{formatTime(entry.created_at)}</TableCell>
                <TableCell>
                  {entryAdmin(entry)}
                  {entry.role && <span className="ms-ds-2 text-sm text-text-faint">{t(`roles.${entry.role}`, { defaultValue: entry.role })}</span>}
                </TableCell>
                <TableCell>
                  <span dir="ltr" className="font-data text-sm">
                    {entry.action}
                  </span>
                </TableCell>
                <TableCell>
                  <Badge variant={OUTCOME_VARIANT[entry.outcome]}>{t(`audit.outcomes.${entry.outcome}`)}</Badge>
                </TableCell>
                <TableCell>{entry.organization ? entry.organization.name : t('audit.none')}</TableCell>
                <TableCell className="max-w-[260px] text-sm text-text-secondary">
                  <span className="line-clamp-2 break-words" title={entry.reason ?? undefined}>
                    {entry.reason ?? t('audit.none')}
                  </span>
                </TableCell>
                <TableCell className="text-sm text-text-secondary" dir="ltr">
                  {entry.ip_address ?? t('audit.none')}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableCard>
    </>
  );
}
