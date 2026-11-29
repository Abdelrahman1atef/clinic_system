import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Filter, Megaphone, Plus, Search, Trash2 } from 'lucide-react';
import * as segmentsApi from '../api/segments';
import { isApiError } from '../api/client';
import { usePermissions } from '../hooks/usePermissions';
import { timeAgo } from '../utils/date';
import { describeFilter } from '../components/segments/describe';
import ExportSegmentButton from '../components/segments/ExportSegmentButton';
import CampaignDialog from '../components/campaigns/CampaignDialog';
import {
  Alert, Button, EmptyState, FilterBar, FilterBarItem, Input, Modal, PageHeader, Pagination, Skeleton, Table, TableActions, TableBody, TableCard,
  TableCell, TableHead, TableHeaderCell, TableRow, buttonClassName, useToast,
} from '../components/ui';
import { useCurrency } from '../hooks/useCurrency';

const TAKE = 25;
const SEARCH_DELAY_MS = 300;

/**
 * 024 US2 (contracts/ui.md *Segments*; MVP v1.19 §14 rule 9, FR-007): the organisation's saved segments, newest first —
 * name (opens it), description, the conditions in words, the last count and when it was counted, who created it —
 * searchable by name, with *Send campaign* (Segmentation Write + Messages Send — 024 US4), *Export* (Segmentation Read)
 * and *Delete* (Segmentation Write, confirmed) on each row and *New segment* (Segmentation Write) in the header.
 */
export default function Segments() {
  const { t, i18n } = useTranslation();
  const units = useCurrency();
  const toast = useToast();
  const { can } = usePermissions();
  const canWrite = can('segmentation', 'write');
  const canCampaign = canWrite && can('messages', 'send');
  const [campaignFor, setCampaignFor] = useState<{ id: string; name: string } | null>(null);
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<segmentsApi.Page<segmentsApi.Segment> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [branches, setBranches] = useState<segmentsApi.BranchOption[] | undefined>(undefined);
  const [toDelete, setToDelete] = useState<segmentsApi.Segment | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [version, setVersion] = useState(0);

  // The search applies a moment after typing stops and returns to page 1.
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(query.trim());
      setPage(1);
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [query]);

  // The list for the current search, page and reload count; `loading` until that request has answered.
  const requestKey = `${search}|${page}|${version}`;
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const loading = loadedKey !== requestKey;

  useEffect(() => {
    let cancelled = false;
    segmentsApi
      .list({ q: search || undefined, skip: (page - 1) * TAKE, take: TAKE })
      .then((result) => {
        if (cancelled) return;
        setData(result);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(isApiError(err) ? err.message : t('errors.unexpected'));
      })
      .finally(() => {
        if (!cancelled) setLoadedKey(requestKey);
      });
    return () => {
      cancelled = true;
    };
  }, [requestKey, search, page, t]);

  // Branch conditions are described by the branch's name — the names are fetched only when a listed segment has one.
  const needsBranches = !!data?.items.some((s) => s.filters.conditions.some((c) => c.field === 'branch_id'));
  useEffect(() => {
    if (!needsBranches || branches) return;
    let cancelled = false;
    segmentsApi
      .options()
      .then((o) => {
        if (!cancelled) setBranches(o.branches);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [needsBranches, branches]);

  const confirmDelete = async () => {
    if (!toDelete) return;
    setDeleting(true);
    try {
      await segmentsApi.remove(toDelete.id);
      toast.show({ variant: 'success', message: t('segments.list.deleted') });
      setToDelete(null);
      setVersion((v) => v + 1);
    } catch (err) {
      toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
    } finally {
      setDeleting(false);
    }
  };

  const newButton = canWrite && (
    <Link to="/marketing/segments/new" className={buttonClassName()}>
      <Plus className="h-4 w-4" aria-hidden="true" />
      {t('segments.new')}
    </Link>
  );

  const pageCount = data ? Math.max(1, Math.ceil(data.total / TAKE)) : 1;
  const items = data?.items ?? [];

  return (
    <div>
      <PageHeader title={t('segments.title')} icon={<Filter />} subtitle={t('segments.subtitle')} actions={newButton} />

      {error && (
        <Alert variant="error" className="mb-ds-5" onDismiss={() => setError(null)}>
          {error}
        </Alert>
      )}

      <FilterBar>
        <FilterBarItem grow>
          <div className="relative">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-faint" aria-hidden="true" />
            <Input
              type="search"
              name="q"
              aria-label={t('segments.list.search')}
              placeholder={t('segments.list.search')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="ps-9"
            />
          </div>
        </FilterBarItem>
      </FilterBar>

      {loading && !data ? (
        <div className="flex flex-col gap-ds-2">
          <span className="sr-only">{t('common.loading')}</span>
          <Skeleton variant="block" />
        </div>
      ) : items.length === 0 && !search ? (
        <EmptyState icon={<Filter />} title={t('segments.list.empty_title')} description={t('segments.list.empty_description')} action={newButton || undefined} />
      ) : (
        <TableCard footer={pageCount > 1 ? <Pagination page={page} pageCount={pageCount} onChange={setPage} /> : undefined}>
          <div aria-busy={loading || undefined}>
            <Table rowOffset={(page - 1) * TAKE}>
              <TableHead>
                <tr>
                  <TableHeaderCell>{t('segments.name')}</TableHeaderCell>
                  <TableHeaderCell>{t('segments.conditions')}</TableHeaderCell>
                  <TableHeaderCell>{t('segments.list.patients')}</TableHeaderCell>
                  <TableHeaderCell>{t('segments.list.created_by')}</TableHeaderCell>
                  <TableHeaderCell align="end">{t('common.actions')}</TableHeaderCell>
                </tr>
              </TableHead>
              <TableBody>
                {items.length === 0 ? (
                  <tr>
                    <TableCell colSpan={5} className="text-center text-text-secondary">
                      {t('segments.list.no_results')}
                    </TableCell>
                  </tr>
                ) : (
                  items.map((segment) => {
                    const creator = i18n.language.startsWith('ar') && segment.created_by.name_ar ? segment.created_by.name_ar : segment.created_by.name;
                    return (
                      <TableRow openOnClick key={segment.id} data-testid={`segment-${segment.id}`}>
                        <TableCell>
                          <Link data-row-details to={`/marketing/segments/${segment.id}`} className="font-semibold text-primary hover:underline">
                            {segment.name}
                          </Link>
                          {segment.description && <div className="max-w-md truncate text-sm text-text-secondary">{segment.description}</div>}
                        </TableCell>
                        <TableCell className="max-w-md text-sm">{describeFilter(segment.filters, t, i18n.language, { branches, moneyDigits: units.digits })}</TableCell>
                        <TableCell>
                          <div className="font-medium tabular-nums">{t('segments.patients_count', { count: segment.patient_count })}</div>
                          <div className="text-sm text-text-secondary">
                            {segment.counted_at ? t('segments.list.counted', { time: timeAgo(segment.counted_at, i18n.language) }) : t('segments.list.never_counted')}
                          </div>
                        </TableCell>
                        <TableCell className="text-sm">{creator}</TableCell>
                        <TableCell align="end">
                          <TableActions>
                            {canCampaign && (
                              <Button
                                variant="ghost"
                                size="sm"
                                aria-label={t('campaigns.send_campaign_named', { name: segment.name })}
                                onClick={() => setCampaignFor({ id: segment.id, name: segment.name })}
                              >
                                <Megaphone className="h-4 w-4" aria-hidden="true" />
                                {t('campaigns.send_campaign')}
                              </Button>
                            )}
                            <ExportSegmentButton segment={{ id: segment.id, name: segment.name }} size="sm" variant="ghost" />
                            {canWrite && (
                              <Button
                                variant="danger"
                                size="sm"
                                iconOnly
                                aria-label={t('segments.list.delete_named', { name: segment.name })}
                                onClick={() => setToDelete(segment)}
                              >
                                <Trash2 className="h-4 w-4" aria-hidden="true" />
                              </Button>
                            )}
                          </TableActions>
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>
        </TableCard>
      )}

      {campaignFor && <CampaignDialog open segment={campaignFor} onClose={() => setCampaignFor(null)} />}

      <Modal
        open={!!toDelete}
        size="sm"
        onClose={() => setToDelete(null)}
        title={t('segments.list.delete_title')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setToDelete(null)} disabled={deleting}>
              {t('common.cancel')}
            </Button>
            <Button variant="danger" onClick={() => void confirmDelete()} isLoading={deleting}>
              {t('common.delete')}
            </Button>
          </>
        }
      >
        <p className="text-md text-text-secondary">{t('segments.list.delete_message', { name: toDelete?.name ?? '', interpolation: { escapeValue: false } })}</p>
      </Modal>
    </div>
  );
}
