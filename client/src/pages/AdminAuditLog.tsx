import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ChevronDown, ChevronUp, History, Inbox, RotateCcw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { usePermissions } from '../hooks/usePermissions';
import * as auditApi from '../api/audit-logs';
import * as usersApi from '../api/users';
import { isApiError } from '../api/client';
import {
  Alert,
  AvatarCell,
  Badge,
  Button,
  FilterBar,
  FilterBarItem,
  Input,
  PageHeader,
  Pagination,
  Select,
  Skeleton,
  Table,
  TableBody,
  TableCard,
  TableCell,
  TableEmpty,
  TableHead,
  TableHeaderCell,
  TableRow,
  type BadgeVariant,
} from '../components/ui';

const PAGE_SIZE = 20;
const COLUMNS = 6;

const ACTION_BADGE: Record<auditApi.AuditAction, BadgeVariant> = {
  create: 'success',
  update: 'info',
  delete: 'danger',
  read: 'neutral',
  login: 'primary',
  logout: 'secondary',
  export: 'warning',
  print: 'warning',
};

type Filters = { entity_type: string; action: auditApi.AuditAction | ''; user_id: string; from: string; to: string };
const EMPTY: Filters = { entity_type: '', action: '', user_id: '', from: '', to: '' };

const formatValue = (value: unknown): string => {
  if (value === null || value === undefined || value === '') return '—';
  if (Array.isArray(value)) return value.map((v) => (typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v))).join(', ');
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
};

/** Spec §17 — Owner/Admin review of the audit trail with filters, pagination and per-row field diffs. */
export default function AdminAuditLog() {
  const { t, i18n } = useTranslation();
  const { can } = usePermissions();
  const [draft, setDraft] = useState<Filters>(EMPTY);
  const [applied, setApplied] = useState<Filters>(EMPTY);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<auditApi.AuditPage | null>(null);
  const [users, setUsers] = useState<usersApi.User[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);

  const canListUsers = can('users', 'read');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await auditApi.list({ ...applied, skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE });
      setData(result);
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setLoading(false);
    }
  }, [applied, page, t]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!canListUsers) return;
    usersApi.list().then(setUsers).catch(() => setUsers([]));
  }, [canListUsers]);

  const apply = (e: FormEvent) => {
    e.preventDefault();
    setPage(1);
    setApplied(draft);
  };

  const reset = () => {
    setDraft(EMPTY);
    setApplied(EMPTY);
    setPage(1);
  };

  const entityLabel = (type: string) => t(`audit.entities.${type}`, { defaultValue: type });
  const actionLabel = (action: string) => t(`audit.actions.${action}`, { defaultValue: t(`actions.${action}`, { defaultValue: action }) });
  const formatTime = (iso: string) => new Date(iso).toLocaleString(i18n.language === 'ar' ? 'ar-SA' : 'en-GB');
  const pageCount = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;
  const entityTypes = data?.meta?.entity_types ?? [];
  const actions = data?.meta?.actions ?? [];

  return (
    <div>
      <PageHeader title={t('audit.title')} icon={<History />} />

      {error && (
        <Alert variant="error" className="mb-ds-5" onDismiss={() => setError(null)}>
          {error}
        </Alert>
      )}

      <form onSubmit={apply}>
        <FilterBar>
          <FilterBarItem>
            <Select
              name="entity_type"
              label={t('audit.entity_type')}
              value={draft.entity_type}
              onChange={(e) => setDraft({ ...draft, entity_type: e.target.value })}
              options={[{ value: '', label: t('audit.all') }, ...entityTypes.map((type) => ({ value: type, label: entityLabel(type) }))]}
            />
          </FilterBarItem>
          <FilterBarItem>
            <Select
              name="action"
              label={t('audit.action')}
              value={draft.action}
              onChange={(e) => setDraft({ ...draft, action: e.target.value as Filters['action'] })}
              options={[{ value: '', label: t('audit.all') }, ...actions.map((a) => ({ value: a, label: actionLabel(a) }))]}
            />
          </FilterBarItem>
          {canListUsers && (
            <FilterBarItem>
              <Select
                name="user_id"
                label={t('audit.user')}
                value={draft.user_id}
                onChange={(e) => setDraft({ ...draft, user_id: e.target.value })}
                options={[{ value: '', label: t('audit.all') }, ...users.map((u) => ({ value: u.id, label: `${u.first_name} ${u.last_name}` }))]}
              />
            </FilterBarItem>
          )}
          <FilterBarItem>
            <Input type="date" name="from" label={t('audit.from')} value={draft.from} onChange={(e) => setDraft({ ...draft, from: e.target.value })} />
          </FilterBarItem>
          <FilterBarItem>
            <Input type="date" name="to" label={t('audit.to')} value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })} />
          </FilterBarItem>
          <Button type="submit">{t('common.apply')}</Button>
          <Button type="button" variant="ghost" onClick={reset}>
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            {t('common.reset')}
          </Button>
        </FilterBar>
      </form>

      <TableCard
        title={t('audit.title')}
        actions={data && <Badge variant="secondary">{t('audit.total', { count: data.total })}</Badge>}
        footer={<Pagination page={page} pageCount={pageCount} onChange={setPage} />}
      >
        <Table>
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('audit.time')}</TableHeaderCell>
              <TableHeaderCell>{t('audit.actor')}</TableHeaderCell>
              <TableHeaderCell>{t('audit.action')}</TableHeaderCell>
              <TableHeaderCell>{t('audit.entity')}</TableHeaderCell>
              <TableHeaderCell>{t('audit.source')}</TableHeaderCell>
              <TableHeaderCell align="end">{t('audit.details')}</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {loading && !data ? (
              <TableRow>
                <TableCell colSpan={COLUMNS}>
                  <span className="sr-only">{t('common.loading')}</span>
                  <div className="flex flex-col gap-ds-2 py-ds-2" aria-hidden="true">
                    <Skeleton />
                    <Skeleton />
                  </div>
                </TableCell>
              </TableRow>
            ) : !data || data.items.length === 0 ? (
              <TableEmpty message={t('audit.no_entries')} colSpan={COLUMNS} icon={<Inbox />} />
            ) : (
              data.items.flatMap((entry) => {
                const open = expanded === entry.id;
                const changes = entry.changes ? Object.entries(entry.changes) : [];
                const rows = [
                  <TableRow key={entry.id}>
                    <TableCell className="whitespace-nowrap tabular-nums text-text-secondary" dir="ltr">
                      {formatTime(entry.created_at)}
                    </TableCell>
                    <TableCell>
                      <AvatarCell name={`${entry.user.first_name} ${entry.user.last_name}`} sub={entry.user.email} />
                    </TableCell>
                    <TableCell>
                      <Badge variant={ACTION_BADGE[entry.action] ?? 'neutral'}>{actionLabel(entry.action)}</Badge>
                    </TableCell>
                    <TableCell>
                      <span className="font-medium">{entityLabel(entry.entity_type)}</span>
                      <span className="ms-ds-2 text-sm text-text-faint tabular-nums" dir="ltr">
                        {entry.entity_id.slice(0, 8)}
                      </span>
                    </TableCell>
                    <TableCell className="text-sm text-text-secondary" dir="ltr">
                      {entry.ip_address ?? '—'}
                    </TableCell>
                    <TableCell align="end">
                      {changes.length > 0 && (
                        <Button variant="ghost" size="sm" onClick={() => setExpanded(open ? null : entry.id)} aria-expanded={open} aria-controls={`changes-${entry.id}`}>
                          {open ? <ChevronUp className="h-4 w-4" aria-hidden="true" /> : <ChevronDown className="h-4 w-4" aria-hidden="true" />}
                          {open ? t('audit.hide_details') : t('audit.details')}
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>,
                ];
                if (open) {
                  rows.push(
                    <TableRow key={`${entry.id}-changes`}>
                      <TableCell colSpan={COLUMNS} className="bg-bg">
                        <dl id={`changes-${entry.id}`} className="grid grid-cols-1 gap-ds-2 py-ds-2 md:grid-cols-2">
                          {changes.map(([field, change]) => (
                            <div key={field} className="rounded-sm border border-border bg-surface p-ds-3">
                              <dt className="text-sm font-semibold text-text">{t(`fields.${field}`, { defaultValue: field })}</dt>
                              <dd className="mt-ds-1 grid grid-cols-2 gap-ds-2 text-sm">
                                <span>
                                  <span className="block text-[11px] uppercase tracking-[0.6px] text-text-faint">{t('audit.before')}</span>
                                  <span className="break-all text-danger-text">{formatValue(change.before)}</span>
                                </span>
                                <span>
                                  <span className="block text-[11px] uppercase tracking-[0.6px] text-text-faint">{t('audit.after')}</span>
                                  <span className="break-all text-success-text">{formatValue(change.after)}</span>
                                </span>
                              </dd>
                            </div>
                          ))}
                        </dl>
                      </TableCell>
                    </TableRow>
                  );
                }
                return rows;
              })
            )}
          </TableBody>
        </Table>
      </TableCard>
    </div>
  );
}
