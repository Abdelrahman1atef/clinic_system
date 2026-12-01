import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Stethoscope } from 'lucide-react';
import * as encountersApi from '../../../api/encounters';
import * as providersApi from '../../../api/providers';
import { isApiError } from '../../../api/client';
import {
  Alert, Badge, FilterBar, FilterBarItem, Pagination, Select, Skeleton, Table, TableBody, TableCard, TableCell, TableEmpty, TableHead, TableHeaderCell, TableRow,
  buttonClassName, type BadgeVariant,
} from '../../ui';
import { dateLocale } from '../../../utils/date';
import { EditedMark } from '../../encounters/EditedMark';
import { VisitSummaryLine } from '../../encounters/VisitSummaryLine';
import { usePermissions } from '../../../hooks/usePermissions';
import { DocumentsMenu } from '../../visit-documents/DocumentsMenu';
import { VisitDocumentDialogs, type VisitDocumentTarget } from '../../visit-documents/VisitDocumentDialogs';
import { canUseDocumentsMenu } from '../../visit-documents/visitDocuments';

const STATUS_VARIANT: Record<encountersApi.EncounterStatus, BadgeVariant> = { in_progress: 'info', completed: 'success', cancelled: 'danger' };
const TAKE = 20;

/**
 * 021 contracts/ui.md §2 (FR-006): every visit of the patient, newest first, filterable by status and provider and
 * paged; a row opens the visit, which offers the way back to this tab (`?from=visits`). The list applies the
 * caller's own scope, as the Visits page does.
 */
export function VisitsTab({ patientId }: { patientId: string }) {
  const { t, i18n } = useTranslation();
  const [items, setItems] = useState<encountersApi.EncounterListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<encountersApi.EncounterStatus | ''>('');
  const [providerId, setProviderId] = useState('');
  const [providers, setProviders] = useState<providersApi.Provider[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // v1.63.14 (MVP §29 VD12): a row's *Documents* menu opens that visit's document dialog.
  const { can } = usePermissions();
  const showDocuments = canUseDocumentsMenu(can);
  const [documentTarget, setDocumentTarget] = useState<VisitDocumentTarget | null>(null);
  const columns = showDocuments ? 9 : 8;

  useEffect(() => {
    providersApi
      .list()
      .then(setProviders)
      .catch(() => setProviders([]));
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await encountersApi.list({
        patient_id: patientId,
        ...(status ? { status } : {}),
        ...(providerId ? { provider_id: providerId } : {}),
        skip: (page - 1) * TAKE,
        take: TAKE,
        summary: true,
      });
      setItems(res.items);
      setTotal(res.total);
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setLoading(false);
    }
  }, [patientId, status, providerId, page, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const dateFmt = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString(dateLocale(i18n.language));
  const pageCount = Math.max(1, Math.ceil(total / TAKE));

  return (
    <div className="space-y-ds-4">
      {error && (
        <Alert variant="error" onDismiss={() => setError(null)}>
          {error}
        </Alert>
      )}
      <div className="flex flex-wrap items-end justify-between gap-ds-3">
        <FilterBar className="mb-0">
          <FilterBarItem>
            <Select
              name="hub_visit_status"
              aria-label={t('encounters.status')}
              value={status}
              onChange={(e) => {
                setPage(1);
                setStatus(e.target.value as encountersApi.EncounterStatus | '');
              }}
              options={[{ value: '', label: t('hub.visits.all_statuses') }, ...encountersApi.ENCOUNTER_STATUSES.map((s) => ({ value: s, label: t(`encounters.statuses.${s}`) }))]}
            />
          </FilterBarItem>
          <FilterBarItem>
            <Select
              name="hub_visit_provider"
              aria-label={t('encounters.provider')}
              value={providerId}
              onChange={(e) => {
                setPage(1);
                setProviderId(e.target.value);
              }}
              options={[{ value: '', label: t('hub.visits.all_providers') }, ...providers.map((p) => ({ value: p.id, label: providersApi.providerName(p, i18n.language) }))]}
            />
          </FilterBarItem>
        </FilterBar>
        {/* FR-024: the visits list, filtered to this patient. */}
        <Link to={`/encounters?patient_id=${patientId}`} className={buttonClassName({ variant: 'ghost', size: 'sm' })}>
          {t('hub.visits.open_list')}
        </Link>
      </div>

      <TableCard title={t('hub.tabs.visits')}>
        <Table rowOffset={(page - 1) * TAKE}>
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('encounters.date')}</TableHeaderCell>
              <TableHeaderCell>{t('encounters.number')}</TableHeaderCell>
              <TableHeaderCell>{t('encounters.provider')}</TableHeaderCell>
              <TableHeaderCell>{t('encounters.status')}</TableHeaderCell>
              <TableHeaderCell>{t('hub.visits.complaint')}</TableHeaderCell>
              <TableHeaderCell>{t('hub.visits.summary')}</TableHeaderCell>
              <TableHeaderCell>{t('hub.visits.findings')}</TableHeaderCell>
              <TableHeaderCell>{t('encounters.procedures')}</TableHeaderCell>
              {showDocuments && <TableHeaderCell>{t('visitDocuments.menu.label')}</TableHeaderCell>}
            </TableRow>
          </TableHead>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={columns}>
                  <span className="sr-only">{t('common.loading')}</span>
                  <div className="flex flex-col gap-ds-2 py-ds-2" aria-hidden="true">
                    <Skeleton />
                    <Skeleton />
                  </div>
                </TableCell>
              </TableRow>
            ) : items.length === 0 ? (
              <TableEmpty message={t('hub.visits.empty')} colSpan={columns} icon={<Stethoscope />} />
            ) : (
              items.map((e) => (
                <TableRow openOnClick key={e.id}>
                  <TableCell>
                    <span dir="ltr">{dateFmt(e.encounter_date)}</span>
                  </TableCell>
                  <TableCell>
                    <Link data-row-details to={`/encounters/${e.id}?from=visits`} className="text-primary hover:underline" dir="ltr">{e.encounter_number}</Link>
                  </TableCell>
                  <TableCell>{providersApi.providerName(e.provider, i18n.language)}</TableCell>
                  <TableCell>
                    <span className="flex flex-wrap items-center gap-ds-1">
                      <Badge variant={STATUS_VARIANT[e.status]}>{t(`encounters.statuses.${e.status}`)}</Badge>
                      <EditedMark at={e.reopened_at} by={e.reopened_by_user ? providersApi.providerName(e.reopened_by_user, i18n.language) : null} reason={(e as { reopen_reason?: string | null }).reopen_reason} />
                    </span>
                  </TableCell>
                  <TableCell className="max-w-[260px] truncate">{e.chief_complaint ?? <span className="text-text-faint">—</span>}</TableCell>
                  <TableCell className="max-w-[320px]">
                    <VisitSummaryLine summary={e.summary} empty />
                  </TableCell>
                  <TableCell className="tabular-nums">{e.counts.diagnoses}</TableCell>
                  <TableCell className="tabular-nums">{e.counts.procedures}</TableCell>
                  {showDocuments && (
                    // The row opens the visit on a click: the menu (and its portal) must not reach it.
                    <TableCell onClick={(event) => event.stopPropagation()}>
                      <DocumentsMenu
                        iconOnly
                        variant="ghost"
                        ariaLabel={t('visitDocuments.menu.for_visit', { number: e.encounter_number })}
                        restAvailable={e.rest_available === true}
                        onChoose={(kind) => setDocumentTarget({ kind, encounterId: e.id, patientId, providerId: e.provider.id })}
                      />
                    </TableCell>
                  )}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
        <Pagination page={page} pageCount={pageCount} onChange={setPage} />
      </TableCard>
      <VisitDocumentDialogs target={documentTarget} onClose={() => setDocumentTarget(null)} />
    </div>
  );
}

export default VisitsTab;
