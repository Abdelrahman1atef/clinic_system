import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { usePermissions } from '../../hooks/usePermissions';
import { FileText, Pencil, Plus, Trash2, XCircle } from 'lucide-react';
import * as encountersApi from '../../api/encounters';
import type { VisitBilling, VisitBillingInvoice, VisitConsultation } from '../../api/invoices';
import { noChargeLabel } from '../billing/visitBilling';
import { personName } from '../billing/status';
import { ReturnRequestDialog } from '../billing/ReturnRequestDialog';
import { CollectedByCell } from './CollectedByCell';
import type { PlanSummary } from '../../api/treatment-plans';
import { isApiError } from '../../api/client';
import {
  Alert, Badge, Button, Card, Checkbox, EmptyState, Modal, Select, Table, TableActions, TableBody, TableCell, TableHead, TableHeaderCell, TableRow, useToast, type BadgeVariant,
} from '../ui';
import { useCurrency } from '../../hooks/useCurrency';
import { useToothLabelMode } from '../../hooks/useToothLabelMode';
import { toothLabelOf, toothWithSurfacesOf, type LabelMode } from '../dental/teeth';
import { namesOf } from './findings/FindingRow';

/**
 * 051 (MVP v1.49 §9 rule 27): a service's teeth in the reader's notation — its tooth with the surfaces, the covered teeth of
 * work spanning several (§10 rule 15), or nothing (the list shows "—").
 */
export const procedureTeethOf = (p: Pick<encountersApi.Procedure, 'tooth_number' | 'tooth_surface' | 'dental'>, mode: LabelMode): string | null => {
  const covered = p.dental?.covered_teeth ?? [];
  if (covered.length > 0) return covered.map((n) => toothLabelOf(n, mode)).join(', ');
  return p.tooth_number != null ? toothWithSurfacesOf(p.tooth_number, p.tooth_surface ?? [], mode) : null;
};

export interface VisitServicesCardProps {
  procedures: encountersApi.Procedure[];
  /** The visit's plans — a procedure of a plan carries its plan number (Treatment Plans Read only). */
  plans: PlanSummary[];
  showPlanBadges: boolean;
  /** An open visit the user may change: add, edit, select and cancel services. */
  editable: boolean;
  onAdd: () => void;
  /** v1.63.10 (MVP §9 rule 31): the visit lacks what the clinic requires before a service - *Add service* is disabled (the page says why). */
  addDisabled?: boolean;
  onEdit: (procedure: encountersApi.Procedure) => void;
  /** After *Cancel selected*: each cancelled procedure as the server answered it. */
  onCancelled: (saved: encountersApi.Procedure[]) => void;
  onRemoved?: (removed: { id: string; encounter_id: string }) => void;
  onExecutionChanged?: (saved: encountersApi.Procedure) => void;
  /** Under the list: how the visit's services reach billing (reception notes N6). */
  billing?: ReactNode;
  /**
   * Owner 2026-10-24 (MVP v1.38 §12 rule 35): the consultation, first among the services — its fee and where it is billed (Invoices
   * Read only; `null` when unknown or not readable).
   */
  consultation?: VisitConsultation | null;
  /** Visit completed: a consultation still to bill reads *Not invoiced* rather than *Billed when the visit is completed*. */
  completed?: boolean;
  /** Opens the invoice that bills the consultation. */
  onOpenInvoice?: (invoiceId: string) => void;
  /**
   * 052 (MVP v1.50 §12 rule 35, *Collected by*): the invoice of each row and who collected it (names for Payments Read holders only) —
   * a column of its own when given; `null` / absent (no Invoices Read, a cancelled visit) leaves it out.
   */
  collection?: VisitBilling | null;
  /**
   * v1.63.8 (§12 rule 44): a return request was sent for a billed service - the caller reads the visit's billing again (the row then
   * shows *Return requested*).
   */
  onReturnRequested?: () => void;
}

/**
 * The visit's *Services* section (MVP §9; US-DOC-06). Reception notes N6/N7 (2026-10-21): a box per service, *Select all* and
 * *Cancel selected* keeps cancelled entries visible. *Remove* hides an erroneous unbilled row and records its audit trail.
 */
export function VisitServicesCard({
  procedures, plans, showPlanBadges, editable, onAdd, addDisabled = false, onEdit, onCancelled, onRemoved, onExecutionChanged,
  billing, consultation = null, completed = false, onOpenInvoice, collection = null, onReturnRequested,
}: VisitServicesCardProps) {
  const { t, i18n } = useTranslation();
  const units = useCurrency();
  const toast = useToast();
  const [labelMode] = useToothLabelMode();
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [confirming, setConfirming] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [removal, setRemoval] = useState<encountersApi.Procedure | null>(null);
  const [removing, setRemoving] = useState(false);
  const [changingProgress, setChangingProgress] = useState<string | null>(null);
  const { can } = usePermissions();
  const remove = async () => {
    if (!removal || !onRemoved || removing) return;
    setRemoving(true);
    try {
      onRemoved(await encountersApi.removeProcedure(removal.id, removal.updated_at));
      setRemoval(null);
      toast.show({ variant: 'success', message: t('encounter.services.removed') });
    } catch (error) {
      toast.show({ variant: 'error', message: isApiError(error) ? error.message : t('errors.unexpected') });
    } finally {
      setRemoving(false);
    }
  };
  const [returning, setReturning] = useState<{ procedure: encountersApi.Procedure; invoice: { id: string; invoice_number: string | null } } | null>(null);
  // v1.63.8 (§12 rule 44): a service on an issued invoice is billed and locked - no edit, no cancel; the way out is a return request.
  const lockOf = (p: encountersApi.Procedure) => {
    const row = collection?.rows[p.id];
    return p.status !== 'cancelled' && row?.locked && row.locked_invoice ? { invoice: row.locked_invoice, request: row.return_request ?? null } : null;
  };
  const anyLocked = procedures.some((p) => lockOf(p));
  const showActions = editable || anyLocked;
  const mayRequestReturn = can('invoices', 'request_return');

  const selectable = editable ? procedures.filter((p) => p.status !== 'cancelled' && !lockOf(p)) : [];
  const chosen = selectable.filter((p) => selected.has(p.id));
  const allChosen = selectable.length > 0 && chosen.length === selectable.length;
  // Owner walk 2026-10-31 (D4): work covered by a fixed-price plan's agreement is not part of the visit's total.
  const coveredIds = new Set(Object.entries(collection?.rows ?? {}).filter(([, r]) => r.covered_by_agreement).map(([id]) => id));
  const total = units.fixed(procedures.filter((p) => p.status !== 'cancelled' && !coveredIds.has(p.id)).reduce((sum, p) => sum + (Number(p.total_price) || 0), Number(consultation?.amount) || 0));
  const rows = procedures.length + (consultation ? 1 : 0);
  // 052 (rule 35, *Collected by*): the invoice of a row, from the visit's billing read.
  const invoiceOf = (invoiceId: string | null | undefined): VisitBillingInvoice | null =>
    (invoiceId && collection?.invoices.find((i) => i.id === invoiceId)) || null;
  const collectedCell = (invoiceId: string | null | undefined, paymentFallback?: ReactNode) => (
    <CollectedByCell invoice={invoiceOf(invoiceId)} currency={units.currency} onOpenInvoice={onOpenInvoice} paymentFallback={paymentFallback} />
  );
  const executionOptions = (['completed', 'partial', 'not_started'] as const).map((value) => ({
    value, label: t(`encounter.procedure.status_${value}`),
  }));
  const changeExecution = async (procedure: encountersApi.Procedure, execution_progress: encountersApi.ProcedureExecutionProgress) => {
    setChangingProgress(procedure.id);
    try {
      const saved = await encountersApi.updateProcedure(procedure.id, { execution_progress, expected_updated_at: procedure.updated_at });
      onExecutionChanged?.(saved);
    } catch (error) {
      toast.show({ variant: 'error', message: isApiError(error) ? error.message : t('errors.unexpected') });
    } finally {
      setChangingProgress(null);
    }
  };

  // A service cancelled elsewhere (its dialog) or a visit that closed drops out of the selection.
  useEffect(() => {
    setSelected((prev) => {
      const open = new Set(selectable.map((p) => p.id));
      const next = new Set([...prev].filter((id) => open.has(id)));
      return next.size === prev.size ? prev : next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [procedures, editable, collection]);

  const toggle = (id: string, on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const cancelChosen = async () => {
    setCancelling(true);
    const done: encountersApi.Procedure[] = [];
    let failure: unknown = null;
    // One at a time: each cancel reverts its own plan item and chart work on the server.
    for (const procedure of chosen) {
      try {
        done.push(await encountersApi.updateProcedure(procedure.id, { status: 'cancelled', ...(procedure.updated_at ? { expected_updated_at: procedure.updated_at } : {}) }));
      } catch (err) {
        failure = err;
        break;
      }
    }
    setCancelling(false);
    setConfirming(false);
    if (done.length > 0) {
      onCancelled(done);
      setSelected((prev) => new Set([...prev].filter((id) => !done.some((d) => d.id === id))));
    }
    if (failure) {
      toast.show({ variant: 'error', message: isApiError(failure) ? failure.message : t('errors.unexpected') });
      return;
    }
    toast.show({ variant: 'success', message: t('encounter.services.cancelled_selected', { count: done.length }) });
  };

  return (
    <Card
      title={t('encounter.procedures')}
      actions={
        editable && (
          <>
            {chosen.length > 0 && (
              <Button size="sm" variant="danger" onClick={() => setConfirming(true)}>
                <XCircle className="h-4 w-4" aria-hidden="true" />
                {t('encounter.services.cancel_selected', { count: chosen.length })}
              </Button>
            )}
            <Button size="sm" onClick={onAdd} disabled={addDisabled}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              {t('encounter.add_procedure')}
            </Button>
          </>
        )
      }
    >
      <div className="md:col-span-2">
        {rows === 0 ? (
          <EmptyState icon={<FileText />} title={t('encounter.no_procedures')} className="py-ds-4" />
        ) : (
          <Table numbered={false}>
            <TableHead>
              <TableRow>
                {editable && (
                  <TableHeaderCell className="w-ds-8">
                    <Checkbox
                      name="services-select-all"
                      label={<span className="sr-only">{t('encounter.services.select_all')}</span>}
                      checked={allChosen}
                      disabled={selectable.length === 0}
                      onChange={(e) => setSelected(e.target.checked ? new Set(selectable.map((p) => p.id)) : new Set())}
                    />
                  </TableHeaderCell>
                )}
                <TableHeaderCell>{t('encounter.services.row_number')}</TableHeaderCell>
                <TableHeaderCell>{t('encounter.services.service_name')}</TableHeaderCell>
                {/* 051 (MVP v1.49 §9 rules 26–27): each service's teeth and the diagnosis it treats. */}
                <TableHeaderCell>{t('encounter.procedure.tooth_column')}</TableHeaderCell>
                <TableHeaderCell>{t('encounter.procedure.linked_to')}</TableHeaderCell>
                <TableHeaderCell>{t('encounter.procedure.quantity')}</TableHeaderCell>
                <TableHeaderCell>{t('encounter.procedure.unit_price')}</TableHeaderCell>
                <TableHeaderCell>{t('encounter.services.procedure_status')}</TableHeaderCell>
                {collection && (
                  <>
                    <TableHeaderCell>{t('encounter.services.payment_status')}</TableHeaderCell>
                    <TableHeaderCell>{t('encounter.collected.column')}</TableHeaderCell>
                    <TableHeaderCell>{t('encounter.services.invoice_number')}</TableHeaderCell>
                  </>
                )}
                {showActions && <TableHeaderCell align="end">{t('common.actions')}</TableHeaderCell>}
              </TableRow>
            </TableHead>
            <TableBody>
              {consultation && (
                <ConsultationRow
                  consultation={consultation}
                  editable={editable}
                  actions={showActions}
                  completed={completed}
                  onOpenInvoice={onOpenInvoice}
                  renderCollection={collection ? (fallback) => collectedCell(consultation.invoice?.id, fallback) : undefined}
                />
              )}
              {procedures.map((p, index) => {
                const lock = lockOf(p);
                return (
                <TableRow openOnClick key={p.id} className={p.status === 'cancelled' ? 'text-text-faint' : undefined}>
                  {editable && (
                    <TableCell>
                      {p.status !== 'cancelled' && !lock && (
                        <Checkbox
                          name={`service-${p.id}`}
                          label={<span className="sr-only">{t('encounter.services.select_one', { name: p.name })}</span>}
                          checked={selected.has(p.id)}
                          onChange={(e) => toggle(p.id, e.target.checked)}
                        />
                      )}
                    </TableCell>
                  )}
                  <TableCell className="whitespace-nowrap tabular-nums">{index + (consultation ? 2 : 1)}</TableCell>
                  <TableCell>
                    {p.name}
                    {p.additional_cost_request && p.additional_cost_request.status !== 'approved' && (
                      <Badge variant={p.additional_cost_request.status.startsWith('pending') ? 'warning' : 'neutral'} className="ms-ds-2" data-testid="pending-approval">
                        {t(p.additional_cost_request.status.startsWith('pending') ? 'additionalCosts.pending_note' : 'additionalCosts.rejected_note')}
                      </Badge>
                    )}
                    {showPlanBadges && p.treatment_plan_id && (
                      <Badge variant="info" className="ms-ds-2">
                        {plans.find((plan) => plan.id === p.treatment_plan_id)?.plan_number ?? ''}
                      </Badge>
                    )}
                    {lock && (
                      <span className="mt-ds-1 block text-sm text-text-secondary" data-testid="billed-note">
                        {t('encounter.services.billed_on', { number: lock.invoice.invoice_number ?? '' })}
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="whitespace-nowrap tabular-nums" data-testid="service-teeth">{procedureTeethOf(p, labelMode) ?? '—'}</TableCell>
                  <TableCell data-testid="service-diagnosis">
                    {p.diagnosis ? (
                      <span className="flex flex-wrap items-center gap-ds-1">
                        {p.diagnosis.code && <Badge variant="secondary"><span dir="ltr">{p.diagnosis.code}</span></Badge>}
                        <span dir="auto">{namesOf(p.diagnosis, i18n.language).main}</span>
                        {p.diagnosis.encounter_id !== p.encounter_id && <Badge variant="neutral">{t('encounter.procedure.earlier_visit')}</Badge>}
                      </span>
                    ) : (
                      '—'
                    )}
                  </TableCell>
                  <TableCell className="tabular-nums">{p.quantity}</TableCell>
                  <TableCell className="whitespace-nowrap"><span dir="ltr">{p.unit_price}</span></TableCell>
                  <TableCell>
                    {onExecutionChanged && p.status !== 'cancelled' ? (
                      <Select
                        name={`service-progress-${p.id}`}
                        aria-label={t('encounter.procedure.execution_for', { name: p.name })}
                        options={executionOptions}
                        value={p.execution_progress ?? 'completed'}
                        disabled={changingProgress !== null}
                        onChange={(event) => void changeExecution(p, event.target.value as encountersApi.ProcedureExecutionProgress)}
                      />
                    ) : (
                      <Badge variant={p.status === 'cancelled' ? 'danger' : (p.execution_progress ?? 'completed') === 'completed' ? 'success' : 'neutral'}>
                        {t(`encounter.procedure.status_${p.status === 'cancelled' ? p.status : p.execution_progress ?? 'completed'}`)}
                      </Badge>
                    )}
                  </TableCell>
                  {collection && (p.status === 'cancelled'
                    ? collectedCell(null, '—')
                    : coveredIds.has(p.id)
                      ? collectedCell(null, t('encounter.collected.covered_by_agreement'))
                      : collectedCell(collection.rows[p.id]?.invoice_id))}
                  {showActions && (
                    <TableCell align="end">
                      <TableActions>
                        {lock ? (
                          lock.request ? (
                            <span className="flex flex-col items-end gap-ds-1">
                              <Badge variant="warning" data-testid="return-requested">{t('encounter.services.return_requested')}</Badge>
                              {lock.request.requested_by && (
                                <span className="text-sm text-text-secondary">{t('encounter.services.return_asked_by', { name: personName(lock.request.requested_by, i18n.language) })}</span>
                              )}
                            </span>
                          ) : (
                            mayRequestReturn && (
                              <Button variant="ghost" size="sm" onClick={() => setReturning({ procedure: p, invoice: lock.invoice })}>
                                {t('encounter.services.request_return')}
                              </Button>
                            )
                          )
                        ) : (
                          editable && (
                            <>
                              <Button data-row-details variant="ghost" size="sm" className="h-9 w-9 p-0 text-primary hover:bg-primary-light hover:text-primary-strong" aria-label={t('common.edit')} onClick={() => onEdit(p)}>
                                <Pencil className="h-5 w-5" aria-hidden="true" />
                              </Button>
                              {onRemoved && (
                                <Button variant="ghost" size="sm" className="h-9 w-9 p-0 text-danger hover:bg-danger-bg hover:text-danger" aria-label={`${t('encounter.services.remove')}: ${p.name}`} onClick={() => setRemoval(p)}>
                                  <Trash2 className="h-5 w-5" aria-hidden="true" />
                                </Button>
                              )}
                            </>
                          )
                        )}
                      </TableActions>
                    </TableCell>
                  )}
                </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
        {rows > 0 && (
          <p className="mt-ds-3 text-end text-md font-semibold text-text" data-testid="visit-total">
            {t('encounter.procedure.visit_total')}: <span dir="ltr">{total}</span>
          </p>
        )}
        {billing && <div className="mt-ds-3 border-t border-border pt-ds-3" data-testid="visit-services-billing">{billing}</div>}
      </div>

      <Modal open={removal !== null} onClose={() => !removing && setRemoval(null)}
        title={t('encounter.services.remove_title')} size="sm" footer={
          <>
            <Button variant="secondary" disabled={removing} onClick={() => setRemoval(null)}>{t('common.cancel')}</Button>
            <Button variant="danger" isLoading={removing} onClick={() => void remove()}>{t('encounter.services.remove')}</Button>
          </>
        }>
        {removal && <p>{t('encounter.services.remove_confirm', { name: removal.name })}</p>}
      </Modal>

      <Modal
        open={confirming}
        onClose={() => !cancelling && setConfirming(false)}
        title={t('encounter.services.cancel_selected_title')}
        size="sm"
        footer={
          <>
            <Button variant="secondary" disabled={cancelling} onClick={() => setConfirming(false)}>{t('encounter.services.keep')}</Button>
            <Button variant="danger" isLoading={cancelling} onClick={() => void cancelChosen()}>
              {t('encounter.services.cancel_selected', { count: chosen.length })}
            </Button>
          </>
        }
      >
        <div className="space-y-ds-3">
          <Alert variant="warning">{t('encounter.services.cancel_selected_confirm', { count: chosen.length })}</Alert>
          <ul className="list-inside list-disc text-md text-text">
            {chosen.map((p) => {
              // 051 (§9 rule 27): the tooth goes with the name, so the right one of several fillings is cancelled.
              const teeth = procedureTeethOf(p, labelMode);
              return (
                <li key={p.id}>
                  {p.name}
                  {teeth && <span className="text-text-secondary"> · {teeth}</span>}
                </li>
              );
            })}
          </ul>
        </div>
      </Modal>

      <ReturnRequestDialog
        open={!!returning}
        procedure={returning ? { id: returning.procedure.id, name: returning.procedure.name } : null}
        invoice={returning?.invoice ?? null}
        onClose={() => setReturning(null)}
        onSaved={() => {
          setReturning(null);
          toast.show({ variant: 'success', message: t('procedureReturns.requested') });
          onReturnRequested?.();
        }}
      />
    </Card>
  );
}

const CONSULTATION_TONE: Record<VisitConsultation['state'], BadgeVariant> = {
  check_in_invoice: 'info',
  visit_invoice: 'info',
  not_on_invoice: 'warning',
  no_charge: 'neutral',
  no_fee: 'neutral',
  // 049 (MVP v1.47 §12 rule 35): the category's fee was never chosen — the consultation is undecided.
  fee_not_set: 'warning',
  pending: 'secondary',
};

/**
 * Owner 2026-10-24 (MVP v1.38 §12 rule 35): the consultation as the first service of the visit — never selectable or editable here (its
 * fee comes from the doctor's or the clinic's fees; reception and the accounts desk change it on the invoice), with where it is billed.
 */
function ConsultationRow({
  consultation: c, editable, actions, completed, onOpenInvoice, renderCollection,
}: {
  consultation: VisitConsultation;
  editable: boolean;
  actions: boolean;
  completed: boolean;
  onOpenInvoice?: (invoiceId: string) => void;
  renderCollection?: (fallback: ReactNode) => ReactNode;
}) {
  const { t } = useTranslation();
  const { can } = usePermissions();
  const status = c.invoice ? t(`invoice.status.${c.invoice.status}`) : '';
  const label =
    c.state === 'no_charge' && c.no_charge_reason
      ? `${noChargeLabel(c.no_charge_reason, t)}${
          c.no_charge_reason === 'treatment_session' && c.session
            ? ` - ${c.session.plan_number}${c.session.number === null ? '' : ` - ${c.session.of === null ? t('treatmentSessions.label_plain', { number: c.session.number }) : t('treatmentSessions.label', { number: c.session.number, total: Math.max(c.session.of, c.session.number) })}`}`
            : ''
        }`
      : c.state === 'pending' && completed
        ? t('billing.no_charge.not_invoiced')
        : t(`encounter.consultation.state.${c.state}`, { status });
  const tone = c.invoice?.status === 'paid' ? 'success' : c.state === 'pending' && completed ? 'warning' : CONSULTATION_TONE[c.state];
  const billingStatus = (
    <span className="flex flex-wrap items-center gap-ds-2">
      <Badge variant={tone}>{label}</Badge>
      {c.state === 'fee_not_set' && can('billing_settings', 'write') && (
        <Link to="/admin/billing" className="text-sm font-semibold text-primary underline-offset-2 hover:underline">
          {t('setup.set_fee')}
        </Link>
      )}
      {c.invoice && onOpenInvoice && !renderCollection && (
        <Button variant="ghost" size="sm" className="h-auto p-0 underline-offset-2 hover:underline" onClick={() => onOpenInvoice(c.invoice!.id)}>
          {c.invoice.invoice_number ? <span dir="ltr">{c.invoice.invoice_number}</span> : t('encounter.consultation.open_draft')}
        </Button>
      )}
    </span>
  );
  return (
    <TableRow data-testid="visit-consultation">
      {editable && <TableCell />}
      <TableCell className="whitespace-nowrap tabular-nums">1</TableCell>
      <TableCell>
        {t(`invoice.consultation_line.${c.visit_category}`)}
      </TableCell>
      <TableCell>—</TableCell>
      <TableCell>—</TableCell>
      <TableCell className="tabular-nums">1</TableCell>
      <TableCell><span dir="ltr">{c.amount}</span></TableCell>
      <TableCell>{renderCollection ? '—' : billingStatus}</TableCell>
      {renderCollection?.(billingStatus)}
      {actions && <TableCell />}
    </TableRow>
  );
}

export default VisitServicesCard;
