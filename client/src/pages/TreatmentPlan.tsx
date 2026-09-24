import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, ClipboardList, Plus, Trash2 } from 'lucide-react';
import * as treatmentPlansApi from '../api/treatment-plans';
import { isApiError } from '../api/client';
import { usePermissions } from '../hooks/usePermissions';
import { PLAN_STATUS_VARIANT, ITEM_STATUS_VARIANT, planActions } from '../components/treatment-plans/status';
import { PlanFormDialog } from '../components/treatment-plans/PlanFormDialog';
import { PhaseDialog } from '../components/treatment-plans/PhaseDialog';
import { PlannedProcedureDialog } from '../components/treatment-plans/PlannedProcedureDialog';
import { AcceptPlanDialog } from '../components/treatment-plans/AcceptPlanDialog';
import { CancelPlanDialog } from '../components/treatment-plans/CancelPlanDialog';
import { CompleteItemDialog } from '../components/treatment-plans/CompleteItemDialog';
import {
  Alert, Badge, Button, Card, DetailCard, DetailRow, EmptyState, Input, Modal, Skeleton, StatCard, StatsGrid, Table, TableActions,
  TableBody, TableCell, TableHead, TableHeaderCell, TableRow, PageHeader,
} from '../components/ui';

const APPROVER_ROLES = new Set(['owner', 'admin']);

/** T026 — treatment plan detail: header, totals, phases and their planned procedures. */
export default function TreatmentPlan() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { can, roles } = usePermissions();
  const isApprover = roles.some((r) => APPROVER_ROLES.has(r));

  const [plan, setPlan] = useState<treatmentPlansApi.PlanDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [editPlanOpen, setEditPlanOpen] = useState(false);
  const [phaseDialog, setPhaseDialog] = useState<{ open: boolean; item: treatmentPlansApi.TreatmentPhase | null }>({ open: false, item: null });
  const [itemDialog, setItemDialog] = useState<{ open: boolean; phaseId: string; item: treatmentPlansApi.PlannedProcedureView | null } | null>(null);
  const [removePhaseId, setRemovePhaseId] = useState<string | null>(null);
  const [removeItemId, setRemoveItemId] = useState<string | null>(null);
  const [acceptOpen, setAcceptOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [presenting, setPresenting] = useState(false);
  const [completeItemId, setCompleteItemId] = useState<string | null>(null);
  const [schedulingId, setSchedulingId] = useState<string | null>(null);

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

  useEffect(() => {
    load();
  }, [load]);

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
            <Button variant="secondary" size="sm" onClick={() => navigate(-1)}>
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              {t('encounter.back')}
            </Button>
          </div>
        }
      />

      {actions.isReadOnly && (
        <Alert variant="info" className="mb-ds-5">{t('treatment_plan.hints.read_only')}</Alert>
      )}

      <StatsGrid className="mb-ds-5">
        <StatCard label={t('treatment_plan.totals.estimated')} value={plan.total_estimated} />
        <StatCard label={t('treatment_plan.totals.discount')} value={plan.total_discount} />
        <StatCard label={t('treatment_plan.totals.final')} value={plan.total_final} />
      </StatsGrid>

      <div className="grid gap-ds-6 md:grid-cols-3">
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
              <DetailRow label={t('treatment_plan.origin_visit')} value={<Link to={`/encounters/${plan.encounter.id}`}>{plan.encounter.encounter_number}</Link>} full />
            )}
            {plan.description && <DetailRow label={t('treatment_plan.description')} value={plan.description} full />}
            {plan.notes && <DetailRow label={t('treatment_plan.notes')} value={plan.notes} full />}
            {plan.acknowledgment_method && (
              <DetailRow label={t('treatment_plan.acknowledgment')} value={t(`treatment_plan.acknowledgment_method.${plan.acknowledgment_method}`)} full />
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
                  <p className="text-sm text-text-muted">{t('treatment_plan.hints.approval_needed')}</p>
                ) : null}
              </div>
            </DetailCard>
          )}
        </div>

        <div className="space-y-ds-5 md:col-span-2">
          {plan.phases.length === 0 ? (
            <EmptyState icon={<ClipboardList />} title={t('treatment_plan.no_phases')} />
          ) : (
            plan.phases.map((phase) => (
              <Card
                key={phase.id}
                title={`${t('treatment_plan.phase')} ${phase.phase_number}: ${phase.name}`}
                actions={
                  <div className="flex items-center gap-ds-2">
                    {createActions.canAddItem ? (
                      <Button size="sm" onClick={() => setItemDialog({ open: true, phaseId: phase.id, item: null })}>
                        <Plus className="h-4 w-4" aria-hidden="true" />
                        {t('treatment_plan.actions.add_procedure')}
                      </Button>
                    ) : can('treatment_plans', 'write') && !actions.isReadOnly ? (
                      <span className="text-sm text-text-muted">{t('treatment_plan.hints.approval_needed')}</span>
                    ) : null}
                    {actions.canEditHeader && (
                      <Button variant="ghost" size="sm" onClick={() => setPhaseDialog({ open: true, item: phase })}>{t('common.edit')}</Button>
                    )}
                    {actions.canRemovePhase && (
                      <Button variant="ghost" size="sm" className="hover:text-danger" onClick={() => setRemovePhaseId(phase.id)}>
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    )}
                  </div>
                }
              >
                <div className="md:col-span-2">
                  {phase.procedures.length === 0 ? (
                    <EmptyState title={t('treatment_plan.no_phases')} className="py-ds-4" />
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
                          <TableRow key={item.id}>
                            <TableCell>{item.name}</TableCell>
                            <TableCell>{item.tooth_number ? `#${item.tooth_number}${item.tooth_surfaces.length ? ` (${item.tooth_surfaces.join(', ')})` : ''}` : '—'}</TableCell>
                            <TableCell><span dir="ltr">{item.estimated_price}</span></TableCell>
                            <TableCell><span dir="ltr">{item.discount}</span></TableCell>
                            <TableCell><span dir="ltr">{item.final_price}</span></TableCell>
                            <TableCell><Badge variant={ITEM_STATUS_VARIANT[item.status]}>{t(`treatment_plan.item_status.${item.status}`)}</Badge></TableCell>
                            <TableCell>
                              {actions.canSchedule && (item.status === 'planned' || item.status === 'scheduled') ? (
                                <div className="flex items-center gap-ds-2">
                                  <Input
                                    type="date"
                                    aria-label={t('treatment_plan.dialog.scheduled_date')}
                                    value={item.scheduled_date ?? ''}
                                    disabled={schedulingId === item.id}
                                    onChange={(e) => setSchedule(item.id, e.target.value || null)}
                                  />
                                  {item.scheduled_date && (
                                    <Button variant="ghost" size="sm" onClick={() => setSchedule(item.id, null)}>{t('common.clear')}</Button>
                                  )}
                                </div>
                              ) : (
                                item.scheduled_date ?? item.completed_date ?? '—'
                              )}
                            </TableCell>
                            <TableCell align="end">
                              <TableActions>
                                {actions.canSchedule && (item.status === 'planned' || item.status === 'scheduled') && (
                                  <Button variant="ghost" size="sm" onClick={() => setCompleteItemId(item.id)}>{t('treatment_plan.actions.complete')}</Button>
                                )}
                                {(actions.canEditItemNotes || actions.canEditPrices) && (
                                  <Button variant="ghost" size="sm" onClick={() => setItemDialog({ open: true, phaseId: phase.id, item })}>{t('common.edit')}</Button>
                                )}
                                {actions.canRemoveItem && (
                                  <Button variant="ghost" size="sm" className="hover:text-danger" onClick={() => setRemoveItemId(item.id)}>
                                    <Trash2 className="h-4 w-4" aria-hidden="true" />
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
        </div>
      </div>

      <PlanFormDialog
        open={editPlanOpen}
        patientId={plan.patient.id}
        plan={plan}
        onClose={() => setEditPlanOpen(false)}
        onSaved={() => { setEditPlanOpen(false); load(); }}
      />
      <AcceptPlanDialog
        open={acceptOpen}
        planId={plan.id}
        onClose={() => setAcceptOpen(false)}
        onSaved={() => { setAcceptOpen(false); load(); }}
      />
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
          item={itemDialog.item}
          pricesLocked={itemDialog.item ? !actions.canEditPrices : !createActions.canEditPrices}
          onClose={() => setItemDialog(null)}
          onSaved={() => { setItemDialog(null); load(); }}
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
    </div>
  );
}
