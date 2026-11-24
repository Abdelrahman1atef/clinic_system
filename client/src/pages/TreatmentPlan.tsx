import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams, Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowLeft, ArrowUp, ClipboardList, Plus, Trash2 } from 'lucide-react';
import * as treatmentPlansApi from '../api/treatment-plans';
import * as invoicesApi from '../api/invoices';
import { isApiError } from '../api/client';
import { SessionsCard } from '../components/treatment-plans/SessionsCard';
import { AgreementCard } from '../components/treatment-plans/AgreementCard';
import { AdditionalCostsCard } from '../components/treatment-plans/AdditionalCostsCard';
import * as patientsApi from '../api/patients';
import { usePermissions } from '../hooks/usePermissions';
import { formatMoney, formatPlainAmount } from '../utils/money';
import { useCurrency } from '../hooks/useCurrency';
import { ReportMenu } from '../components/reports/ReportMenu';
import { invoicePath } from '../components/billing/status';
import { PlanInvoiceDialog } from '../components/billing/PlanInvoiceDialog';
import { PLAN_STATUS_VARIANT, ITEM_STATUS_VARIANT, planActions } from '../components/treatment-plans/status';
import { PlanFormDialog } from '../components/treatment-plans/PlanFormDialog';
import { PhaseDialog } from '../components/treatment-plans/PhaseDialog';
import { PlannedProcedureDialog } from '../components/treatment-plans/PlannedProcedureDialog';
import { AcceptPlanDialog } from '../components/treatment-plans/AcceptPlanDialog';
import { DocumentViewer } from '../components/documents/DocumentViewer';
import { CancelPlanDialog } from '../components/treatment-plans/CancelPlanDialog';
import { CompleteItemDialog } from '../components/treatment-plans/CompleteItemDialog';
import { PatientStrip } from '../components/patients/PatientStrip';
import { useStripPatient } from '../components/patients/stripPatient';
import { backLink, withFrom } from '../components/patients/backLink';
import { useToothLabelMode } from '../hooks/useToothLabelMode';
import { toothWithSurfacesOf } from '../components/dental/teeth';
import {
  Alert, Badge, Button, Card, DetailCard, DetailRow, EmptyState, Input, Modal, Skeleton, StatCard, StatsGrid, Table, TableActions,
  TableBody, TableCell, TableHead, TableHeaderCell, TableRow, PageHeader, useToast,
} from '../components/ui';

/** Server returns scheduled/completed dates as full ISO datetimes; both the date-picker's
 * value and the read-only display need just the date part. */
const toDateOnly = (iso: string) => iso.slice(0, 10);

/** T026 — treatment plan detail: header, totals, phases and their planned procedures. */
export default function TreatmentPlan() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { t, i18n } = useTranslation();
  const clinicCurrency = useCurrency();
  // Audit 2026-10-25 CLN-02: plan items read in the reader's notation, never the stored Universal number.
  const [labelMode] = useToothLabelMode();
  const { can, isApprover } = usePermissions();
  const toast = useToast();
  // 022 US6: the plan's billed / paid / remaining (Invoices Read) and the *Invoice plan…* dialog (Invoices Create).
  const [figures, setFigures] = useState<invoicesApi.PlanInvoices | null>(null);
  const [planInvoiceOpen, setPlanInvoiceOpen] = useState(false);
  const canSeeBilling = can('invoices', 'read');

  const [plan, setPlan] = useState<treatmentPlansApi.PlanDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [newPhaseName, setNewPhaseName] = useState('');
  const [phaseError, setPhaseError] = useState<string | null>(null);
  const [addingPhase, setAddingPhase] = useState(false);

  const [editPlanOpen, setEditPlanOpen] = useState(false);
  const [phaseDialog, setPhaseDialog] = useState<{ open: boolean; item: treatmentPlansApi.TreatmentPhase | null }>({ open: false, item: null });
  const [itemDialog, setItemDialog] = useState<{ open: boolean; phaseId: string; item: treatmentPlansApi.PlannedProcedureView | null } | null>(null);
  const [removePhaseId, setRemovePhaseId] = useState<string | null>(null);
  const [removeItemId, setRemoveItemId] = useState<string | null>(null);
  const [acceptOpen, setAcceptOpen] = useState(false);
  const [signedFormId, setSignedFormId] = useState<string | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [presenting, setPresenting] = useState(false);
  const [completeItemId, setCompleteItemId] = useState<string | null>(null);
  const [schedulingId, setSchedulingId] = useState<string | null>(null);
  const [amendConfirmOpen, setAmendConfirmOpen] = useState(false);
  const [amending, setAmending] = useState(false);
  // 013 B011-1: an open item of a presented/accepted/in-progress plan is cancelled (never removed), after confirming.
  const [cancelItemId, setCancelItemId] = useState<string | null>(null);
  // 013 B011-3: a phase move is in flight (renumbering takes one or two requests).
  const [reordering, setReordering] = useState(false);
  const [searchParams] = useSearchParams();
  // 021 FR-031: the patient strip (name, age, gender, alerts) — the page works without it.
  const stripPatient = useStripPatient(plan?.patient.id ?? null);

  /** 056: *Book session* - the Appointments page opens its booking filled with the patient, the plan's doctor and the plan. */
  const bookSession = async () => {
    if (!plan) return;
    try {
      const patient = await patientsApi.get(plan.patient.id);
      navigate('/appointments', { state: { bookPatient: patient, providerId: plan.provider.id, type: 'follow_up', treatmentPlan: { id: plan.id, number: plan.plan_number } } });
    } catch (err) {
      toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
    }
  };

  const load = useCallback(() => {
    if (!id) return;
    setLoading(true);
    treatmentPlansApi
      .get(id)
      .then((data) => {
        setPlan(data);
        setError(null);
      })
      .catch((err: unknown) => setError(isApiError(err) ? err.message : t('errors.unexpected')))
      .finally(() => setLoading(false));
  }, [id, t]);

  const addPhaseInline = async () => {
    if (!plan || !newPhaseName.trim()) return;
    setAddingPhase(true);
    try {
      await treatmentPlansApi.addPhase(plan.id, { name: newPhaseName.trim() });
      setNewPhaseName('');
      load();
    } catch (err) {
      setPhaseError(isApiError(err) ? (Object.values(err.fieldErrors)[0] ?? err.message) : t('errors.unexpected'));
    } finally {
      setAddingPhase(false);
    }
  };

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!id || !canSeeBilling) return;
    let cancelled = false;
    invoicesApi
      .ofPlan(id)
      .then((f) => !cancelled && setFigures(f))
      .catch(() => !cancelled && setFigures(null));
    return () => {
      cancelled = true;
    };
  }, [id, canSeeBilling]);

  if (loading) {
    return (
      <div className="space-y-ds-4">
        <span className="sr-only">{t('common.loading')}</span>
        <Skeleton variant="block" />
        <Skeleton variant="block" />
      </div>
    );
  }
  if (error) return <Alert variant="error">{error}</Alert>;
  if (!plan) return <EmptyState icon={<ClipboardList />} title={t('encounter.not_found')} />;

  const actions = planActions(plan.status, can, isApprover, 'update');
  const createActions = planActions(plan.status, can, isApprover, 'create');
  // 021 FR-032: *Back* returns where the plan was opened from — a hub tab (Plans by default), Today or the plans list.
  const back = backLink(searchParams.get('from'), plan.patient.id, { tab: 'plans', list: '/treatment-plans' });
  const backLabel = back.kind === 'patient' ? t('visit.back.patient') : back.kind === 'today' ? t('visit.back.today') : t('visit.back.plans');

  const removePhase = async () => {
    if (!removePhaseId) return;
    try {
      await treatmentPlansApi.removePhase(removePhaseId);
      setRemovePhaseId(null);
      load();
    } catch (err) {
      setRemovePhaseId(null);
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    }
  };

  const removeItem = async () => {
    if (!removeItemId) return;
    try {
      await treatmentPlansApi.removeItem(removeItemId);
      setRemoveItemId(null);
      load();
    } catch (err) {
      setRemoveItemId(null);
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    }
  };

  const setSchedule = async (itemId: string, date: string | null) => {
    setSchedulingId(itemId);
    try {
      await treatmentPlansApi.updateItem(itemId, { scheduled_date: date });
      load();
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setSchedulingId(null);
    }
  };

  const present = async () => {
    setPresenting(true);
    try {
      await treatmentPlansApi.present(plan.id);
      load();
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setPresenting(false);
    }
  };

  const doAmend = async () => {
    setAmending(true);
    try {
      const created = await treatmentPlansApi.amend(plan.id);
      setAmendConfirmOpen(false);
      navigate(`/treatment-plans/${created.id}`);
    } catch (err) {
      setAmendConfirmOpen(false);
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setAmending(false);
    }
  };

  const cancelItem = async () => {
    if (!cancelItemId) return;
    try {
      await treatmentPlansApi.updateItem(cancelItemId, { status: 'cancelled' });
      setCancelItemId(null);
      load();
    } catch (err) {
      setCancelItemId(null);
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    }
  };

  /** 013 B011-3: move a phase up or down — phases are renumbered 1..n, sending only the values that change. */
  const movePhase = async (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= plan.phases.length) return;
    const order = [...plan.phases];
    [order[index], order[target]] = [order[target], order[index]];
    setReordering(true);
    try {
      for (const [i, phase] of order.entries()) {
        if (phase.sort_order !== i + 1) await treatmentPlansApi.updatePhase(phase.id, { sort_order: i + 1 });
      }
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setReordering(false);
      load();
    }
  };

  const isOpenItem = (item: treatmentPlansApi.PlannedProcedureView) => item.status === 'planned' || item.status === 'scheduled';

  const supersededItems = plan.superseded_items
    .map((itemId) => plan.phases.flatMap((p) => p.procedures).find((i) => i.id === itemId))
    .filter((i): i is treatmentPlansApi.PlannedProcedureView => !!i);

  return (
    <div>
      <PageHeader
        title={plan.title}
        icon={<ClipboardList />}
        subtitle={t('treatment_plan.number') + ': ' + plan.plan_number}
        actions={
          <div className="flex items-center gap-ds-2">
            <Badge variant={PLAN_STATUS_VARIANT[plan.status]} size="lg">{t(`treatment_plan.status.${plan.status}`)}</Badge>
            {actions.canPresent && (
              <Button size="sm" isLoading={presenting} onClick={present}>{t('treatment_plan.actions.present')}</Button>
            )}
            {actions.canAccept && (
              <Button size="sm" onClick={() => setAcceptOpen(true)}>{t('treatment_plan.actions.accept')}</Button>
            )}
            {actions.canCancel && (
              <Button variant="danger" size="sm" onClick={() => setCancelOpen(true)}>{t('treatment_plan.actions.cancel')}</Button>
            )}
            {/* 062 FR-030: the plan as a PDF - print, save, or file in the patient's documents; display only, the figures are the plan's stored ones */}
            <ReportMenu
              label={t('treatment_plan.report.print')}
              kind="treatment_plan"
              patientId={plan.patient.id}
              subjectId={plan.id}
              fileName={`treatment-plan-${plan.plan_number}.pdf`}
              buildPdfBlob={async () => {
                // @react-pdf/renderer is a lazy chunk - never imported from a statically-reachable module.
                const { buildTreatmentPlanReportBlob } = await import('../reports/TreatmentPlanReport');
                return buildTreatmentPlanReportBlob({ plan, currency: clinicCurrency.currency, labelMode, rtl: i18n.language === 'ar', t });
              }}
            />
            {can('invoices', 'create') && ['accepted', 'in_progress', 'completed'].includes(plan.status) && (
              <Button variant="secondary" size="sm" onClick={() => setPlanInvoiceOpen(true)}>{t('planInvoice.action')}</Button>
            )}
            {actions.canAmend && (
              <Button variant="secondary" size="sm" onClick={() => setAmendConfirmOpen(true)}>{t('treatment_plan.actions.amend')}</Button>
            )}
            <Button variant="secondary" size="sm" onClick={() => navigate(back.to)}>
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              {backLabel}
            </Button>
          </div>
        }
      />

      {stripPatient && <PatientStrip patient={stripPatient} hubTab="plans" className="mb-ds-5 rounded-md border border-border bg-surface px-ds-4" />}

      {actions.isReadOnly && (
        <Alert variant="info" className="mb-ds-5">{t('treatment_plan.hints.read_only')}</Alert>
      )}

      {(plan.amends || plan.amended_by) && (
        <div className="mb-ds-5 flex flex-wrap gap-ds-2 text-md text-text-secondary">
          {plan.amends && (
            <Link to={`/treatment-plans/${plan.amends.id}`}>{t('treatment_plan.amends', { number: plan.amends.plan_number })}</Link>
          )}
          {plan.amended_by && (
            <Link to={`/treatment-plans/${plan.amended_by.id}`}>{t('treatment_plan.amended_by', { number: plan.amended_by.plan_number })}</Link>
          )}
        </div>
      )}

      {supersededItems.length > 0 && (
        <Alert variant="warning" className="mb-ds-5">
          <p>{t('treatment_plan.superseded_warning')}</p>
          <p className="mt-ds-2 font-semibold">{t('treatment_plan.superseded_items_title')}</p>
          <ul className="mt-ds-1 space-y-ds-1">
            {supersededItems.map((item) => (
              <li key={item.id} className="flex items-center justify-between gap-ds-2">
                <span>{item.name}</span>
                {isApprover && (
                  <Button variant="ghost" size="sm" onClick={() => setCancelItemId(item.id)}>{t('treatment_plan.actions.cancel_item')}</Button>
                )}
              </li>
            ))}
          </ul>
        </Alert>
      )}

      <StatsGrid className="mb-ds-5">
        <StatCard label={t('treatment_plan.totals.estimated')} value={formatMoney(plan.total_estimated, clinicCurrency.currency, i18n.language)} />
        <StatCard label={t('treatment_plan.totals.discount')} value={formatMoney(plan.total_discount, clinicCurrency.currency, i18n.language)} />
        <StatCard label={t('treatment_plan.totals.final')} value={formatMoney(plan.total_final, clinicCurrency.currency, i18n.language)} />
      </StatsGrid>

      {figures && (
        <StatsGrid className="mb-ds-5">
          <StatCard label={t('planInvoice.billed_gross')} value={formatMoney(figures.billed, figures.currency, i18n.language)} />
          <StatCard label={t('planInvoice.paid')} value={formatMoney(figures.paid, figures.currency, i18n.language)} />
          <StatCard label={t('planInvoice.remaining_owed')} value={formatMoney(figures.remaining, figures.currency, i18n.language)} />
        </StatsGrid>
      )}
      <PlanInvoiceDialog
        open={planInvoiceOpen}
        plan={plan}
        invoicedIds={figures?.invoiced_item_ids}
        onClose={() => setPlanInvoiceOpen(false)}
        onCreated={(invoice) => {
          setPlanInvoiceOpen(false);
          // What the server left out (already invoiced, or a cancelled item asked for by name) is said before the draft opens.
          const skipped = (['already_invoiced', 'cancelled'] as const)
            .map((reason) => ({ reason, names: (invoice.skipped ?? []).filter((s) => s.reason === reason).map((s) => s.name) }))
            .filter((g) => g.names.length > 0)
            .map((g) => t(`planInvoice.skipped.${g.reason}`, { names: g.names.join(', ') }));
          if (skipped.length > 0) toast.show({ variant: 'warning', message: skipped.join(' ') });
          navigate(invoicePath(invoice.id));
        }}
      />

      <div className="grid grid-cols-1 gap-ds-6 md:grid-cols-3">
        <div className="space-y-ds-5 md:col-span-1">
          <DetailCard
            title={t('treatment_plan.patient')}
            actions={actions.canEditHeader && (
              <Button variant="ghost" size="sm" onClick={() => setEditPlanOpen(true)}>{t('common.edit')}</Button>
            )}
          >
            <DetailRow
              label={t('treatment_plan.patient')}
              value={<Link to={`/patients/${plan.patient.id}`}>{plan.patient.first_name} {plan.patient.last_name}</Link>}
              full
            />
            <DetailRow label={t('treatment_plan.provider')} value={`${plan.provider.first_name} ${plan.provider.last_name}`} full />
            {plan.encounter && (
              <DetailRow label={t('treatment_plan.origin_visit')} value={<Link to={withFrom(`/encounters/${plan.encounter.id}`, 'plans')}>{plan.encounter.encounter_number}</Link>} full />
            )}
            {plan.description && <DetailRow label={t('treatment_plan.description')} value={plan.description} full />}
            {plan.notes && <DetailRow label={t('treatment_plan.notes')} value={plan.notes} full />}
            {plan.acknowledgment_method && (
              <DetailRow label={t('treatment_plan.acknowledgment')} value={t(`treatment_plan.acknowledgment_method.${plan.acknowledgment_method}`)} full />
            )}
            {plan.acknowledgment_document_id && can('documents', 'read') && (
              <DetailRow
                label={t('treatment_plan.signed_form')}
                value={<Button variant="ghost" size="sm" onClick={() => setSignedFormId(plan.acknowledgment_document_id ?? null)}>{t('treatment_plan.signed_form')}</Button>}
                full
              />
            )}
            {plan.cancel_reason && <DetailRow label={t('treatment_plan.cancel_reason')} value={plan.cancel_reason} full />}
          </DetailCard>

          {!actions.isReadOnly && (
            <DetailCard title={t('common.actions')}>
              <div className="flex flex-col gap-ds-2 md:col-span-2">
                {createActions.canAddPhase ? (
                  <Button size="sm" onClick={() => setPhaseDialog({ open: true, item: null })}>
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    {t('treatment_plan.actions.add_phase')}
                  </Button>
                ) : can('treatment_plans', 'write') && plan.status !== 'draft' ? (
                  <p className="text-sm text-text-secondary">{t('treatment_plan.hints.approval_needed')}</p>
                ) : null}
              </div>
            </DetailCard>
          )}
          {/* 057 (MVP v1.57 §11, §12): how the plan is priced, what is billed and what is left. */}
          {plan.agreement && (
            <AgreementCard
              plan={plan}
              figures={figures}
              canBill={can('invoices', 'create')}
              onBilled={(invoice) => {
                load();
                navigate(invoicePath(invoice.id));
              }}
            />
          )}
          {/* 058 (MVP v1.58 §11): extra work asked of the patient and finance - request, consent, approval. */}
          {['accepted', 'in_progress', 'completed'].includes(plan.status) && (
            <AdditionalCostsCard planId={plan.id} planStatus={plan.status} onPlanChanged={load} />
          )}
          {/* 056 (MVP v1.56 §11): the plan's sessions - estimate, list, *Book session* (the booking opens on the Appointments page). */}
          {plan.status !== 'cancelled' && (
            <SessionsCard
              plan={plan}
              canWrite={can('treatment_plans', 'write')}
              canBook={can('appointments', 'create')}
              onChanged={setPlan}
              onBook={() => void bookSession()}
            />
          )}
        </div>

        <div className="space-y-ds-5 md:col-span-2">
          {plan.phases.length === 0 ? (
            <EmptyState icon={<ClipboardList />} title={t('treatment_plan.no_phases')} />
          ) : (
            plan.phases.map((phase, index) => (
              <Card
                key={phase.id}
                title={`${t('treatment_plan.phase')} ${index + 1}: ${phase.name}`}
                actions={
                  <div className="flex items-center gap-ds-2">
                    {actions.canEditContent && plan.phases.length > 1 && (
                      <>
                        <Button variant="ghost" size="sm" iconOnly aria-label={t('treatment_plan.actions.move_up')} disabled={index === 0 || reordering} onClick={() => movePhase(index, -1)}>
                          <ArrowUp className="h-4 w-4" aria-hidden="true" />
                        </Button>
                        <Button variant="ghost" size="sm" iconOnly aria-label={t('treatment_plan.actions.move_down')} disabled={index === plan.phases.length - 1 || reordering} onClick={() => movePhase(index, 1)}>
                          <ArrowDown className="h-4 w-4" aria-hidden="true" />
                        </Button>
                      </>
                    )}
                    {createActions.canAddItem ? (
                      <Button size="sm" onClick={() => setItemDialog({ open: true, phaseId: phase.id, item: null })}>
                        <Plus className="h-4 w-4" aria-hidden="true" />
                        {t('treatment_plan.actions.add_procedure')}
                      </Button>
                    ) : can('treatment_plans', 'write') && !actions.isReadOnly ? (
                      <span className="text-sm text-text-secondary">{t('treatment_plan.hints.approval_needed')}</span>
                    ) : null}
                    {/* 013 B011-5: renaming/re-ordering a phase is plan content (§11 rule 8), not header. */}
                    {actions.canEditContent && (
                      <Button variant="ghost" size="sm" onClick={() => setPhaseDialog({ open: true, item: phase })}>{t('common.edit')}</Button>
                    )}
                    {actions.canRemovePhase && (plan.status === 'draft' || !phase.procedures.some(isOpenItem)) && (
                      <Button variant="ghost" size="sm" className="hover:text-danger" onClick={() => setRemovePhaseId(phase.id)}>
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    )}
                  </div>
                }
              >
                <div className="md:col-span-2">
                  {phase.procedures.length === 0 ? (
                    <EmptyState title={t('treatment_plan.no_procedures')} className="py-ds-4" />
                  ) : (
                    <Table>
                      <TableHead>
                        <TableRow>
                          <TableHeaderCell>{t('encounter.procedure.name')}</TableHeaderCell>
                          <TableHeaderCell>{t('treatment_plan.dialog.tooth_number')}</TableHeaderCell>
                          <TableHeaderCell>{t('encounter.procedure.unit_price')}</TableHeaderCell>
                          <TableHeaderCell>{t('treatment_plan.dialog.discount')}</TableHeaderCell>
                          <TableHeaderCell>{t('treatment_plan.dialog.final_price')}</TableHeaderCell>
                          <TableHeaderCell>{t('encounter.procedure.status')}</TableHeaderCell>
                          <TableHeaderCell>{t('treatment_plan.dialog.scheduled_date')}</TableHeaderCell>
                          <TableHeaderCell align="end">{t('common.actions')}</TableHeaderCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {phase.procedures.map((item) => (
                          <TableRow openOnClick key={item.id}>
                            <TableCell>{item.name}</TableCell>
                            <TableCell>{item.tooth_number ? toothWithSurfacesOf(item.tooth_number, item.tooth_surfaces, labelMode) : '—'}</TableCell>
                            <TableCell><span dir="ltr">{formatPlainAmount(item.estimated_price, clinicCurrency.currency, i18n.language)}</span></TableCell>
                            <TableCell><span dir="ltr">{formatPlainAmount(item.discount, clinicCurrency.currency, i18n.language)}</span></TableCell>
                            <TableCell><span dir="ltr">{formatPlainAmount(item.final_price, clinicCurrency.currency, i18n.language)}</span></TableCell>
                            <TableCell><Badge variant={ITEM_STATUS_VARIANT[item.status]}>{t(`treatment_plan.item_status.${item.status}`)}</Badge></TableCell>
                            <TableCell>
                              {actions.canSchedule && (item.status === 'planned' || item.status === 'scheduled') ? (
                                <div className="flex items-center gap-ds-2">
                                  <Input
                                    type="date"
                                    aria-label={t('treatment_plan.dialog.scheduled_date')}
                                    value={item.scheduled_date ? toDateOnly(item.scheduled_date) : ''}
                                    disabled={schedulingId === item.id}
                                    onChange={(e) => setSchedule(item.id, e.target.value || null)}
                                  />
                                  {item.scheduled_date && (
                                    <Button variant="ghost" size="sm" onClick={() => setSchedule(item.id, null)}>{t('common.clear')}</Button>
                                  )}
                                </div>
                              ) : (
                                (item.scheduled_date && toDateOnly(item.scheduled_date)) ?? (item.completed_date && toDateOnly(item.completed_date)) ?? '—'
                              )}
                            </TableCell>
                            <TableCell align="end">
                              <TableActions>
                                {actions.canSchedule && (item.status === 'planned' || item.status === 'scheduled') && (
                                  <Button variant="ghost" size="sm" onClick={() => setCompleteItemId(item.id)}>{t('treatment_plan.actions.complete')}</Button>
                                )}
                                {(actions.canEditItemNotes || actions.canEditPrices) && (
                                  <Button data-row-details variant="ghost" size="sm" onClick={() => setItemDialog({ open: true, phaseId: phase.id, item })}>{t('common.edit')}</Button>
                                )}
                                {actions.canRemoveItem && (
                                  <Button variant="ghost" size="sm" className="hover:text-danger" onClick={() => setRemoveItemId(item.id)}>
                                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                                  </Button>
                                )}
                                {actions.canCancelItem && isOpenItem(item) && (
                                  <Button variant="ghost" size="sm" className="hover:text-danger" onClick={() => setCancelItemId(item.id)}>
                                    {t('treatment_plan.actions.cancel_item')}
                                  </Button>
                                )}
                              </TableActions>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  )}
                </div>
              </Card>
            ))
          )}
          {/* 014 P6 (S011-1): add the next phase right where the phases end. */}
          {createActions.canAddPhase && (
            <form
              className="flex flex-wrap items-end gap-ds-3"
              onSubmit={(e) => {
                e.preventDefault();
                void addPhaseInline();
              }}
            >
              <Input
                name="inline_phase_name"
                label={t('treatment_plan.inline_phase_label')}
                value={newPhaseName}
                error={phaseError ?? undefined}
                onChange={(e) => {
                  setNewPhaseName(e.target.value);
                  setPhaseError(null);
                }}
                className="min-w-[240px]"
              />
              <Button type="submit" variant="secondary" isLoading={addingPhase} disabled={!newPhaseName.trim()}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                {t('treatment_plan.actions.add_phase')}
              </Button>
            </form>
          )}
        </div>
      </div>

      <PlanFormDialog
        open={editPlanOpen}
        patientId={plan.patient.id}
        plan={plan}
        pricesLocked={!actions.canEditPrices}
        providerLocked={!actions.canEditContent}
        onClose={() => setEditPlanOpen(false)}
        onSaved={() => { setEditPlanOpen(false); load(); }}
      />
      <AcceptPlanDialog
        open={acceptOpen}
        planId={plan.id}
        patientId={plan.patient.id}
        planNumber={plan.plan_number}
        pricing={{
          total: plan.total_final,
          phases: plan.phases.map((ph) => ({ id: ph.id, name: ph.name, total: ph.procedures.filter((i) => i.status !== 'cancelled').reduce((sum, i) => sum + Number(i.final_price), 0).toString() })),
        }}
        onClose={() => setAcceptOpen(false)}
        onSaved={() => { setAcceptOpen(false); load(); }}
      />
      <DocumentViewer documentId={signedFormId} onClose={() => setSignedFormId(null)} />
      <CancelPlanDialog
        open={cancelOpen}
        planId={plan.id}
        onClose={() => setCancelOpen(false)}
        onSaved={() => { setCancelOpen(false); load(); }}
      />
      {completeItemId && (
        <CompleteItemDialog
          open={completeItemId !== null}
          itemId={completeItemId}
          onClose={() => setCompleteItemId(null)}
          onSaved={() => { setCompleteItemId(null); load(); }}
        />
      )}
      <PhaseDialog
        open={phaseDialog.open}
        planId={plan.id}
        phase={phaseDialog.item}
        onClose={() => setPhaseDialog({ open: false, item: null })}
        onSaved={() => { setPhaseDialog({ open: false, item: null }); load(); }}
      />
      {itemDialog && (
        <PlannedProcedureDialog
          open={itemDialog.open}
          phaseId={itemDialog.phaseId}
          patientId={plan?.patient.id}
          item={itemDialog.item}
          pricesLocked={itemDialog.item ? !actions.canEditPrices : !createActions.canEditPrices}
          contentLocked={itemDialog.item ? !actions.canEditContent : false}
          onClose={() => setItemDialog(null)}
          onSaved={(options) => {
            if (!options?.again && !options?.partial) setItemDialog(null);
            load();
          }}
        />
      )}

      <Modal
        open={removePhaseId !== null}
        onClose={() => setRemovePhaseId(null)}
        title={t('common.confirm')}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setRemovePhaseId(null)}>{t('common.cancel')}</Button>
            <Button variant="danger" onClick={removePhase}>{t('common.delete')}</Button>
          </>
        }
      >
        <p className="text-md text-text">{t('treatment_plan.confirm_remove_phase')}</p>
      </Modal>

      <Modal
        open={removeItemId !== null}
        onClose={() => setRemoveItemId(null)}
        title={t('common.confirm')}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setRemoveItemId(null)}>{t('common.cancel')}</Button>
            <Button variant="danger" onClick={removeItem}>{t('common.delete')}</Button>
          </>
        }
      >
        <p className="text-md text-text">{t('treatment_plan.confirm_remove_item')}</p>
      </Modal>

      <Modal
        open={cancelItemId !== null}
        onClose={() => setCancelItemId(null)}
        title={t('treatment_plan.actions.cancel_item')}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCancelItemId(null)}>{t('common.cancel')}</Button>
            <Button variant="danger" onClick={cancelItem}>{t('treatment_plan.actions.cancel_item')}</Button>
          </>
        }
      >
        <p className="text-md text-text">{t('treatment_plan.confirm_cancel_item')}</p>
      </Modal>

      <Modal
        open={amendConfirmOpen}
        onClose={() => setAmendConfirmOpen(false)}
        title={t('treatment_plan.actions.amend')}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setAmendConfirmOpen(false)}>{t('common.cancel')}</Button>
            <Button isLoading={amending} onClick={doAmend}>{t('common.confirm')}</Button>
          </>
        }
      >
        <p className="text-md text-text">{t('treatment_plan.confirm_amend')}</p>
      </Modal>
    </div>
  );
}
