import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Ban, Inbox, Receipt } from 'lucide-react';
import * as billingApi from '../../api/billing';
import * as invoicesApi from '../../api/invoices';
import { isApiError } from '../../api/client';
import { usePermissions } from '../../hooks/usePermissions';
import { localToday } from '../../utils/date';
import { NoChargeDialog } from './NoChargeDialog';
import { invoicePath, personName } from './status';
import {
  Alert, Badge, Button, FilterBar, FilterBarItem, Pagination, SegmentedControl, Select, Skeleton, Table, TableActions, TableBody, TableCard, TableCell, TableEmpty, TableHead,
  TableHeaderCell, TableRow, useToast,
} from '../ui';

const PAGE_SIZE = 20;
const STATES: billingApi.VisitListState[] = ['not_invoiced', 'no_charge', 'stale_draft', 'no_visit'];
const REASONS: invoicesApi.NoChargeReason[] = ['free_follow_up', 'covered_by_plan', 'waived'];

export interface VisitsToInvoicePanelProps {
  /** The doctor filter's list (the page's Invoices Read source); empty hides the filter. */
  providers: billingApi.PersonRef[];
}

/**
 * MVP v1.17 §12 rule 27 (revised 2026-10-08, R11): the missed-charge control on the Invoices page — completed visits *Not
 * invoiced* (the default list), with *No charge* (by reason) or whose draft waits unissued for more than two days. Each row offers
 * *Create invoice* (Invoices Create — opens the new draft) and, while not invoiced, *Mark no charge* (Invoices Update); a stale
 * draft opens. A doctor's list holds their own visits only (the server scopes it).
 */
export function VisitsToInvoicePanel({ providers }: VisitsToInvoicePanelProps) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const toast = useToast();
  const { can } = usePermissions();
  const [listState, setListState] = useState<billingApi.VisitListState>('not_invoiced');
  const [reason, setReason] = useState('');
  const [providerId, setProviderId] = useState('');
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<billingApi.VisitToInvoice[]>([]);
  const [noVisit, setNoVisit] = useState<billingApi.NoVisitRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [waiving, setWaiving] = useState<billingApi.VisitToInvoice | null>(null);
  const canCreate = can('invoices', 'create');
  const canWaive = can('invoices', 'update');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await billingApi.visitsToInvoice({
        state: listState,
        reason: listState === 'no_charge' && reason ? (reason as invoicesApi.NoChargeReason) : undefined,
        provider_id: providerId || undefined,
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
      });
      if (listState === 'no_visit') {
        setNoVisit(result.items as billingApi.NoVisitRow[]);
        setItems([]);
      } else {
        setItems(result.items as billingApi.VisitToInvoice[]);
        setNoVisit([]);
      }
      setTotal(result.total);
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setLoading(false);
    }
  }, [listState, reason, providerId, page, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const filter = <T,>(setter: (v: T) => void) => (v: T) => {
    setter(v);
    setPage(1);
  };

  /** Charging the visit: the visit's draft (made when it has none — idempotent), opened at once. */
  const createInvoice = async (row: billingApi.VisitToInvoice) => {
    setBusy(row.encounter_id);
    try {
      navigate(invoicePath((await invoicesApi.forEncounter(row.encounter_id)).id));
    } catch (err) {
      toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
      setBusy(null);
    }
  };

  const billingCell = (row: billingApi.VisitToInvoice) => {
    if (row.state === 'stale_draft' && row.invoice) {
      return <Badge variant="secondary">{t('visitsToInvoice.draft_since', { date: localToday(new Date(row.invoice.created_at)) })}</Badge>;
    }
    if (row.state === 'no_charge' && row.reason) return <Badge variant="neutral">{t(`billing.no_charge.reason_names.${row.reason}`)}</Badge>;
    return <Badge variant="warning">{t('billing.no_charge.not_invoiced')}</Badge>;
  };

  return (
    <div>
      {error && <Alert variant="error" className="mb-ds-4">{error}</Alert>}
      <FilterBar>
        <FilterBarItem>
          <SegmentedControl
            name="visits-state"
            aria-label={t('visitsToInvoice.list')}
            value={listState}
            onChange={(v) => v && filter(setListState)(v)}
            options={STATES.map((s) => ({ value: s, label: t(`visitsToInvoice.states.${s}`) }))}
          />
        </FilterBarItem>
        {listState === 'no_charge' && (
          <FilterBarItem>
            <Select
              name="visits-reason"
              aria-label={t('visitsToInvoice.reason')}
              value={reason}
              onChange={(e) => filter(setReason)(e.target.value)}
              options={[{ value: '', label: t('visitsToInvoice.all_reasons') }, ...REASONS.map((r) => ({ value: r, label: t(`billing.no_charge.reason_names.${r}`) }))]}
            />
          </FilterBarItem>
        )}
        {providers.length > 0 && (
          <FilterBarItem>
            <Select
              name="visits-provider"
              aria-label={t('visitsToInvoice.provider')}
              value={providerId}
              onChange={(e) => filter(setProviderId)(e.target.value)}
              options={[{ value: '', label: t('invoice.all_providers') }, ...providers.map((p) => ({ value: p.id, label: personName(p, i18n.language) }))]}
            />
          </FilterBarItem>
        )}
      </FilterBar>
      <p className="mb-ds-3 text-sm text-text-secondary">{t('visitsToInvoice.subtitle', { count: total })}</p>

      {listState === 'no_visit' ? (
        <TableCard>
          <Table rowOffset={(page - 1) * PAGE_SIZE}>
            <TableHead>
              <TableRow>
                <TableHeaderCell>{t('visitsToInvoice.appointment')}</TableHeaderCell>
                <TableHeaderCell>{t('visitsToInvoice.date')}</TableHeaderCell>
                <TableHeaderCell>{t('visitsToInvoice.patient')}</TableHeaderCell>
                <TableHeaderCell>{t('visitsToInvoice.provider')}</TableHeaderCell>
                <TableHeaderCell>{t('visitsToInvoice.no_visit_reason')}</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {loading && noVisit.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5}><Skeleton /></TableCell>
                </TableRow>
              ) : noVisit.length === 0 ? (
                <TableEmpty message={t('visitsToInvoice.empty.no_visit')} colSpan={5} icon={<Inbox />} />
              ) : (
                noVisit.map((row) => (
                  <TableRow key={row.appointment_id}>
                    <TableCell><span dir="ltr" className="tabular-nums">{row.appointment_number}</span></TableCell>
                    <TableCell><span dir="ltr">{row.appointment_date}</span></TableCell>
                    <TableCell>{personName(row.patient, i18n.language)}</TableCell>
                    <TableCell>{personName(row.provider, i18n.language)}</TableCell>
                    <TableCell>
                      {row.reason ?? '—'}
                      {row.completed_by && <span className="ms-ds-1 text-text-secondary">{t('visitsToInvoice.waived_by', { name: personName(row.completed_by, i18n.language) })}</span>}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
          <Pagination page={page} pageCount={Math.max(1, Math.ceil(total / PAGE_SIZE))} onChange={setPage} />
        </TableCard>
      ) : (
      <TableCard>
        <Table rowOffset={(page - 1) * PAGE_SIZE}>
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('visitsToInvoice.visit')}</TableHeaderCell>
              <TableHeaderCell>{t('visitsToInvoice.date')}</TableHeaderCell>
              <TableHeaderCell>{t('visitsToInvoice.patient')}</TableHeaderCell>
              <TableHeaderCell>{t('visitsToInvoice.provider')}</TableHeaderCell>
              <TableHeaderCell>{t('visitsToInvoice.billing')}</TableHeaderCell>
              <TableHeaderCell>{t('visitsToInvoice.note')}</TableHeaderCell>
              <TableHeaderCell>{t('common.actions')}</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {loading && items.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7}><Skeleton /></TableCell>
              </TableRow>
            ) : items.length === 0 ? (
              <TableEmpty message={t(`visitsToInvoice.empty.${listState}`)} colSpan={7} icon={<Inbox />} />
            ) : (
              items.map((row) => (
                <TableRow openOnClick key={row.encounter_id}>
                  <TableCell><span dir="ltr" className="tabular-nums">{row.encounter_number}</span></TableCell>
                  <TableCell><span dir="ltr">{row.encounter_date}</span></TableCell>
                  <TableCell>{personName(row.patient, i18n.language)}</TableCell>
                  <TableCell>{personName(row.provider, i18n.language)}</TableCell>
                  <TableCell>{billingCell(row)}</TableCell>
                  <TableCell>
                    {row.note ? (
                      <span>
                        {row.note}
                        {row.no_charge_by && <span className="ms-ds-1 text-text-secondary">{t('visitsToInvoice.waived_by', { name: personName(row.no_charge_by, i18n.language) })}</span>}
                      </span>
                    ) : (
                      '—'
                    )}
                  </TableCell>
                  <TableCell>
                    <TableActions>
                      {row.state === 'stale_draft' && row.invoice ? (
                        <Button data-row-details size="sm" variant="ghost" aria-label={t('visitsToInvoice.open_named', { visit: row.encounter_number })} onClick={() => navigate(invoicePath(row.invoice!.id))}>
                          {t('invoice.open')}
                        </Button>
                      ) : (
                        canCreate && (
                          <Button
                            size="sm"
                            variant="ghost"
                            isLoading={busy === row.encounter_id}
                            aria-label={t('visitsToInvoice.create_named', { visit: row.encounter_number })}
                            onClick={() => void createInvoice(row)}
                          >
                            <Receipt className="h-4 w-4" aria-hidden="true" />
                            {t('billing.create_invoice')}
                          </Button>
                        )
                      )}
                      {row.state === 'not_invoiced' && canWaive && (
                        <Button size="sm" variant="ghost" aria-label={t('visitsToInvoice.mark_named', { visit: row.encounter_number })} onClick={() => setWaiving(row)}>
                          <Ban className="h-4 w-4" aria-hidden="true" />
                          {t('billing.no_charge.mark')}
                        </Button>
                      )}
                    </TableActions>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
        <Pagination page={page} pageCount={Math.max(1, Math.ceil(total / PAGE_SIZE))} onChange={setPage} />
      </TableCard>
      )}

      <NoChargeDialog
        open={!!waiving}
        visit={waiving ? { id: waiving.encounter_id, encounter_number: waiving.encounter_number, patient: personName(waiving.patient, i18n.language) } : null}
        onClose={() => setWaiving(null)}
        onSaved={(result) => {
          setWaiving(null);
          toast.show({ variant: 'success', message: 'status' in result ? t('billing.no_charge.requested') : t('billing.no_charge.saved') });
          void load();
        }}
      />
    </div>
  );
}

export default VisitsToInvoicePanel;
