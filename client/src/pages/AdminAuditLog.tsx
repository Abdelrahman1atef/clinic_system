import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ChevronDown, ChevronUp, History, Inbox, RotateCcw, User as UserIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useFormatTime } from '../utils/time';
import { usePermissions } from '../hooks/usePermissions';
import * as auditApi from '../api/audit-logs';
import * as usersApi from '../api/users';
import { isApiError } from '../api/client';
import { saveBlob } from '../utils/download';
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
  TableActions,
  TableBody,
  TableCard,
  TableCell,
  TableEmpty,
  TableHead,
  TableHeaderCell,
  TableRow,
  type BadgeVariant,
} from '../components/ui';
import { dateLocale } from '../utils/date';

const PAGE_SIZE = 20;
const COLUMNS = 7;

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

const FILTER_KEYS = ['entity_type', 'action', 'user_id', 'from', 'to'] as const;
type FilterKey = (typeof FILTER_KEYS)[number];

const formatValue = (value: unknown): string => {
  if (value === null || value === undefined || value === '') return '—';
  if (Array.isArray(value)) return value.map((v) => (typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v))).join(', ');
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
};

/**
 * Spec §17 — Owner/Admin review of the audit trail with filters, pagination and per-row field diffs.
 * 013: filters apply as soon as they change and live in the page address (B004-3); each entry shows its
 * description (B004-1) and opens the full history of its entity or of its acting user (B004-2).
 */
export default function AdminAuditLog() {
  const { t, i18n } = useTranslation();
  const fmt = useFormatTime();
  const { can } = usePermissions();
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState<auditApi.AuditPage | null>(null);
  const [meta, setMeta] = useState<auditApi.AuditPage['meta']>();
  const [users, setUsers] = useState<usersApi.User[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);

  const canListUsers = can('users', 'read');
  const filter = (k: FilterKey) => params.get(k) ?? '';
  const page = Number(params.get('page')) || 1;
  const entityId = params.get('entity_id');
  const supportSession = params.get('support_session');
  const query = params.toString();

  const load = useCallback(
    async (signal: { cancelled: boolean }) => {
      const current = new URLSearchParams(query);
      const skip = ((Number(current.get('page')) || 1) - 1) * PAGE_SIZE;
      const historyOf = current.get('entity_id');
      setLoading(true);
      try {
        const result = historyOf
          ? await auditApi.forEntity(current.get('entity_type') ?? '', historyOf, { skip, take: PAGE_SIZE })
          : await auditApi.list({
              entity_type: current.get('entity_type') ?? '',
              action: (current.get('action') ?? '') as auditApi.AuditAction | '',
              user_id: current.get('user_id') ?? '',
              ...(current.get('support_session') ? { support_session: current.get('support_session') as string } : {}),
              from: current.get('from') ?? '',
              to: current.get('to') ?? '',
              skip,
              take: PAGE_SIZE,
            });
        if (signal.cancelled) return;
        setData(result);
        // The entity history endpoint returns no filter options — keep the last ones.
        if (result.meta) setMeta(result.meta);
        setError(null);
      } catch (err) {
        if (!signal.cancelled) setError(isApiError(err) ? err.message : t('errors.unexpected'));
      } finally {
        if (!signal.cancelled) setLoading(false);
      }
    },
    [query, t]
  );

  // 062 FR-031: the filters on screen as a file - CSV, or the same table as Excel (typed cells, right-to-left in Arabic)
  const [exporting, setExporting] = useState(false);
  const exportEntries = async (excel: boolean) => {
    const current = new URLSearchParams(query);
    setExporting(true);
    try {
      const file = await auditApi.downloadCsv({
        entity_type: current.get('entity_type') ?? '',
        action: (current.get('action') ?? '') as auditApi.AuditAction | '',
        user_id: current.get('user_id') ?? '',
        ...(current.get('support_session') ? { support_session: current.get('support_session') as string } : {}),
        from: current.get('from') ?? '',
        to: current.get('to') ?? '',
      });
      if (excel) {
        const { buildXlsxFromCsv } = await import('../components/exchange/buildXlsx');
        await buildXlsxFromCsv(file.blob, file.fileName.replace(/\.csv$/i, '.xlsx'), { rtl: i18n.language === 'ar' });
      } else saveBlob(file.blob, file.fileName);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setExporting(false);
    }
  };

  useEffect(() => {
    const signal = { cancelled: false };
    void load(signal);
    return () => {
      signal.cancelled = true;
    };
  }, [load]);

  useEffect(() => {
    if (!canListUsers) return;
    usersApi.list().then(setUsers).catch(() => setUsers([]));
  }, [canListUsers]);

  /** Changing a filter applies it at once and returns to page 1; the address keeps it for reloads and links. */
  const setFilter = (key: FilterKey, value: string) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value) next.set(key, value);
        else next.delete(key);
        next.delete('page');
        next.delete('entity_id');
        return next;
      },
      { replace: true }
    );

  const setPage = (p: number) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (p > 1) next.set('page', String(p));
        else next.delete('page');
        return next;
      },
      { replace: true }
    );

  const reset = () => setParams({}, { replace: true });
  const showEntityHistory = (entry: auditApi.AuditEntry) => setParams({ entity_type: entry.entity_type, entity_id: entry.entity_id });
  const showUserHistory = (entry: auditApi.AuditEntry) => {
    if (entry.user_id) setParams({ user_id: entry.user_id });
  };

  const entityLabel = (type: string) => t(`audit.entities.${type}`, { defaultValue: type });
  const actionLabel = (action: string) => t(`audit.actions.${action}`, { defaultValue: t(`actions.${action}`, { defaultValue: action }) });
  const formatTime = (iso: string) => {
    const d = new Date(iso);
    const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    return `${d.toLocaleDateString(dateLocale(i18n.language))} ${fmt(hhmm)}`;
  };
  const pageCount = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;
  const entityTypes = meta?.entity_types ?? [];
  const actions = meta?.actions ?? [];

  return (
    <div>
      <PageHeader title={t('audit.title')} icon={<History />} />

      {error && (
        <Alert variant="error" className="mb-ds-5" onDismiss={() => setError(null)}>
          {error}
        </Alert>
      )}

      {supportSession && !entityId && (
        <Alert variant="info" className="mb-ds-5">
          <div className="flex flex-wrap items-center justify-between gap-ds-2">
            <span>{t('audit.support_session_filter')}</span>
            <Button variant="ghost" size="sm" onClick={reset}>{t('audit.show_all')}</Button>
          </div>
        </Alert>
      )}

      {entityId && (
        <Alert variant="info" className="mb-ds-5">
          <div className="flex flex-wrap items-center justify-between gap-ds-2">
            <span>{t('audit.history_of', { entity: entityLabel(filter('entity_type')), id: entityId.slice(0, 8) })}</span>
            <Button variant="ghost" size="sm" onClick={reset}>{t('audit.show_all')}</Button>
          </div>
        </Alert>
      )}

      {!entityId && (
        <FilterBar>
          <FilterBarItem>
            <Select
              name="entity_type"
              label={t('audit.entity_type')}
              value={filter('entity_type')}
              onChange={(e) => setFilter('entity_type', e.target.value)}
              options={[{ value: '', label: t('audit.all') }, ...entityTypes.map((type) => ({ value: type, label: entityLabel(type) }))]}
            />
          </FilterBarItem>
          <FilterBarItem>
            <Select
              name="action"
              label={t('audit.action')}
              value={filter('action')}
              onChange={(e) => setFilter('action', e.target.value)}
              options={[{ value: '', label: t('audit.all') }, ...actions.map((a) => ({ value: a, label: actionLabel(a) }))]}
            />
          </FilterBarItem>
          {canListUsers && (
            <FilterBarItem>
              <Select
                name="user_id"
                label={t('audit.user')}
                value={filter('user_id')}
                onChange={(e) => setFilter('user_id', e.target.value)}
                options={[{ value: '', label: t('audit.all') }, ...users.map((u) => ({ value: u.id, label: `${u.first_name} ${u.last_name}` }))]}
              />
            </FilterBarItem>
          )}
          <FilterBarItem>
            <Input type="date" name="from" label={t('audit.from')} value={filter('from')} onChange={(e) => setFilter('from', e.target.value)} />
          </FilterBarItem>
          <FilterBarItem>
            <Input type="date" name="to" label={t('audit.to')} value={filter('to')} onChange={(e) => setFilter('to', e.target.value)} />
          </FilterBarItem>
          <Button type="button" variant="ghost" onClick={reset}>
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            {t('common.reset')}
          </Button>
        </FilterBar>
      )}

      <TableCard
        title={t('audit.title')}
        actions={
          data && (
            <div className="flex items-center gap-ds-2">
              <Badge variant="secondary">{t('audit.total', { count: data.total })}</Badge>
              {!entityId && (
                <>
                  <Button variant="secondary" size="sm" isLoading={exporting} onClick={() => void exportEntries(false)}>
                    {t('audit.export_csv')}
                  </Button>
                  <Button variant="secondary" size="sm" isLoading={exporting} onClick={() => void exportEntries(true)}>
                    {t('audit.export_xlsx')}
                  </Button>
                </>
              )}
            </div>
          )
        }
        footer={<Pagination page={page} pageCount={pageCount} onChange={setPage} />}
      >
        <Table rowOffset={(page - 1) * PAGE_SIZE}>
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('audit.time')}</TableHeaderCell>
              <TableHeaderCell>{t('audit.actor')}</TableHeaderCell>
              <TableHeaderCell>{t('audit.action')}</TableHeaderCell>
              <TableHeaderCell>{t('audit.entity')}</TableHeaderCell>
              <TableHeaderCell>{t('audit.description')}</TableHeaderCell>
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
                const description = entry.entity_type === 'staff_chat'
                  ? t(`audit.staff_chat.${entry.description}`, { defaultValue: entry.description })
                  : entry.description;
                const rows = [
                  <TableRow openOnClick key={entry.id}>
                    <TableCell className="whitespace-nowrap tabular-nums text-text-secondary" dir="ltr">
                      {formatTime(entry.created_at)}
                    </TableCell>
                    <TableCell>
                      {entry.user ? (
                        <AvatarCell
                          name={`${entry.user.first_name} ${entry.user.last_name}`}
                          // 064: the branch's staff code sits beside the actor, so the checklist answers "who, by which code".
                          sub={
                            entry.impersonator
                              ? t('audit.by_support', { name: entry.impersonator.name })
                              : [entry.user.email ?? entry.user.username ?? '', entry.actor_staff_code ? t('audit.staff_code', { code: entry.actor_staff_code }) : '']
                                  .filter(Boolean)
                                  .join(' · ')
                          }
                        />
                      ) : (
                        <AvatarCell name={entry.impersonator?.name ?? t('audit.unknown_actor')} sub={t('audit.support_role')} />
                      )}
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
                    <TableCell className="max-w-[320px] text-sm text-text-secondary">
                      <span className="line-clamp-2 break-words" title={description}>
                        {description}
                      </span>
                    </TableCell>
                    <TableCell className="text-sm text-text-secondary" dir="ltr">
                      {entry.ip_address ?? '—'}
                    </TableCell>
                    <TableCell align="end">
                      <TableActions>
                        {!entityId && (
                          <Button variant="ghost" size="sm" onClick={() => showEntityHistory(entry)}>
                            <History className="h-4 w-4" aria-hidden="true" />
                            {t('audit.entity_history')}
                          </Button>
                        )}
                        <Button variant="ghost" size="sm" disabled={!entry.user_id} onClick={() => showUserHistory(entry)}>
                          <UserIcon className="h-4 w-4" aria-hidden="true" />
                          {t('audit.user_history')}
                        </Button>
                        {changes.length > 0 && (
                          <Button data-row-details variant="ghost" size="sm" onClick={() => setExpanded(open ? null : entry.id)} aria-expanded={open} aria-controls={`changes-${entry.id}`}>
                            {open ? <ChevronUp className="h-4 w-4" aria-hidden="true" /> : <ChevronDown className="h-4 w-4" aria-hidden="true" />}
                            {open ? t('audit.hide_details') : t('audit.details')}
                          </Button>
                        )}
                      </TableActions>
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
