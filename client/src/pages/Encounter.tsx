import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, ArrowLeft, CalendarPlus, CheckCircle2, ClipboardList, FileText, Pill, Plus, RotateCcw, ShieldAlert, Stethoscope, Trash2, XCircle } from 'lucide-react';
import * as encountersApi from '../api/encounters';
import * as treatmentPlansApi from '../api/treatment-plans';
import { isApiError } from '../api/client';
import { usePermissions } from '../hooks/usePermissions';
import { useFieldErrors } from '../hooks/useFieldErrors';
import { DiagnosisDialog } from '../components/encounters/DiagnosisDialog';
import { ProcedureDialog } from '../components/encounters/ProcedureDialog';
import DentalChartSection from '../components/dental/DentalChartSection';
import { PlanFormDialog } from '../components/treatment-plans/PlanFormDialog';
import { EncounterPlansCard } from '../components/treatment-plans/EncounterPlansCard';
import { EncounterDocumentsCard } from '../components/documents/EncounterDocumentsCard';
import {
  Alert, Badge, Button, Card, Checkbox, DetailCard, DetailRow, EmptyState, Input, Modal, PageHeader, Skeleton, Table, TableActions, TableBody, TableCell,
  TableHead, TableHeaderCell, TableRow, Textarea, useToast, type BadgeVariant,
} from '../components/ui';

const STATUS_VARIANT: Record<encountersApi.EncounterStatus, BadgeVariant> = { in_progress: 'info', completed: 'success', cancelled: 'danger' };

export default function Encounter() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { t, i18n } = useTranslation();
  // Date-only columns arrive as UTC midnight ISO strings; format them in UTC so no timezone shifts the day.
  const dateFmt = (iso: string) => new Date(iso).toLocaleDateString(i18n.language === 'ar' ? 'ar-SA' : 'en-GB', { timeZone: 'UTC' });
  const { can } = usePermissions();
  const toast = useToast();
  const form = useFieldErrors();

  const [encounter, setEncounter] = useState<encountersApi.EncounterDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notes, setNotes] = useState({ chief_complaint: '', clinical_notes: '', examination_notes: '' });
  const [followUp, setFollowUp] = useState({ follow_up_needed: false, follow_up_date: '', follow_up_notes: '' });
  const [busy, setBusy] = useState(false);

  const [diagnosisDialog, setDiagnosisDialog] = useState<{ open: boolean; item: encountersApi.Diagnosis | null }>({ open: false, item: null });
  const [procedureDialog, setProcedureDialog] = useState<{ open: boolean; item: encountersApi.Procedure | null }>({ open: false, item: null });
  const [dentalChartOpen, setDentalChartOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [confirmAction, setConfirmAction] = useState<'complete' | 'reopen' | null>(null);
  const [removeDiagnosisId, setRemoveDiagnosisId] = useState<string | null>(null);
  const [planDialogOpen, setPlanDialogOpen] = useState(false);
  const [plans, setPlans] = useState<treatmentPlansApi.PlanSummary[]>([]);

  const load = useCallback(() => {
    if (!id) return;
    setLoading(true);
    encountersApi
      .get(id)
      .then((data) => {
        setEncounter(data);
        setNotes({ chief_complaint: data.chief_complaint ?? '', clinical_notes: data.clinical_notes ?? '', examination_notes: data.examination_notes ?? '' });
        setFollowUp({ follow_up_needed: data.follow_up_needed, follow_up_date: data.follow_up_date?.slice(0, 10) ?? '', follow_up_notes: data.follow_up_notes ?? '' });
        setError(null);
      })
      .catch((err: unknown) => setError(isApiError(err) ? err.message : t('errors.unexpected')))
      .finally(() => setLoading(false));
  }, [id, t]);

  useEffect(() => {
    load();
  }, [load]);

  const canReadPlans = can('treatment_plans', 'read');

  useEffect(() => {
    if (!canReadPlans || !encounter) {
      setPlans([]);
      return;
    }
    treatmentPlansApi
      .listForPatient(encounter.patient.id)
      .then((r) => setPlans(r.items as treatmentPlansApi.PlanSummary[]))
      .catch(() => setPlans([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canReadPlans, encounter?.patient.id, encounter?.procedures.length]);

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
  if (!encounter) return <EmptyState icon={<Stethoscope />} title={t('encounter.not_found')} />;

  const canUpdate = can('encounters', 'update');
  const isOpen = encounter.status === 'in_progress';
  const patientName = `${encounter.patient.first_name} ${encounter.patient.last_name}`;

  const saveNotes = async () => {
    setBusy(true);
    form.reset();
    try {
      const updated = await encountersApi.update(encounter.id, { ...notes });
      setEncounter(updated);
      toast.show({ variant: 'success', message: t('encounter.notes_saved') });
    } catch (err) {
      form.setFromError(err);
    } finally {
      setBusy(false);
    }
  };

  const saveFollowUp = async () => {
    setBusy(true);
    form.reset();
    try {
      const updated = await encountersApi.update(encounter.id, {
        follow_up_needed: followUp.follow_up_needed,
        follow_up_date: followUp.follow_up_needed ? followUp.follow_up_date || null : null,
        follow_up_notes: followUp.follow_up_notes || undefined,
      });
      setEncounter(updated);
    } catch (err) {
      form.setFromError(err);
    } finally {
      setBusy(false);
    }
  };

  const complete = async () => {
    setBusy(true);
    try {
      const updated = await encountersApi.complete(encounter.id);
      setEncounter(updated);
      if (updated.warnings?.length) toast.show({ variant: 'warning', message: t(`encounter.warning_${updated.warnings[0]}`) });
      else toast.show({ variant: 'success', message: t('encounter.completed') });
    } catch (err) {
      toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
    } finally {
      setBusy(false);
      setConfirmAction(null);
    }
  };

  const cancel = async () => {
    setBusy(true);
    form.reset();
    try {
      const updated = await encountersApi.cancel(encounter.id, cancelReason);
      setEncounter(updated);
      toast.show({ variant: 'success', message: t('encounter.cancelled') });
      setCancelOpen(false);
      setCancelReason('');
    } catch (err) {
      form.setFromError(err);
    } finally {
      setBusy(false);
    }
  };

  const reopen = async () => {
    setBusy(true);
    try {
      const updated = await encountersApi.reopen(encounter.id);
      setEncounter(updated);
      toast.show({ variant: 'success', message: t('encounter.reopened') });
    } catch (err) {
      toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
    } finally {
      setBusy(false);
      setConfirmAction(null);
    }
  };

  const removeDiagnosis = async () => {
    if (!removeDiagnosisId) return;
    try {
      await encountersApi.removeDiagnosis(removeDiagnosisId);
      setRemoveDiagnosisId(null);
      toast.show({ variant: 'success', message: t('common.delete') });
      load();
    } catch (err) {
      setRemoveDiagnosisId(null);
      toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
    }
  };

  const bookFollowUp = () => navigate('/appointments', { state: { bookPatient: encounter.patient, date: followUp.follow_up_date || undefined, providerId: encounter.provider?.id } });

  return (
    <div>
      <PageHeader
        title={t('encounter.title', { number: encounter.encounter_number })}
        icon={<Stethoscope />}
        actions={
          <div className="flex items-center gap-ds-2">
            <Badge variant={STATUS_VARIANT[encounter.status]} size="lg">{t(`encounters.statuses.${encounter.status}`)}</Badge>
            {can('dental_chart', 'read') && (
              <Button variant="secondary" size="sm" onClick={() => setDentalChartOpen(true)}>
                {t('encounter.dental_chart')}
              </Button>
            )}
            <Button variant="secondary" size="sm" onClick={() => navigate('/encounters')}>
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              {t('encounter.back')}
            </Button>
          </div>
        }
      />

      {!isOpen && (
        <Alert variant="info" className="mb-ds-5">
          {t('encounter.read_only_notice', { status: t(`encounters.statuses.${encounter.status}`) })}
        </Alert>
      )}

      {(encounter.patient.alerts.allergies || encounter.patient.alerts.chronic_conditions || encounter.patient.alerts.current_medications || encounter.patient.alerts.no_show_flag) && (
        <Alert variant="warning" className="mb-ds-5">
          <div className="space-y-ds-1">
            {encounter.patient.alerts.allergies && <p><AlertTriangle className="inline h-4 w-4 me-ds-1" aria-hidden="true" />{t('encounter.alert_allergies')}: {encounter.patient.alerts.allergies}</p>}
            {encounter.patient.alerts.chronic_conditions && <p><ShieldAlert className="inline h-4 w-4 me-ds-1" aria-hidden="true" />{t('encounter.alert_chronic')}: {encounter.patient.alerts.chronic_conditions}</p>}
            {encounter.patient.alerts.current_medications && <p><Pill className="inline h-4 w-4 me-ds-1" aria-hidden="true" />{t('encounter.alert_medications')}: {encounter.patient.alerts.current_medications}</p>}
            {encounter.patient.alerts.no_show_flag && <p>{t('encounter.alert_no_show')}</p>}
          </div>
        </Alert>
      )}

      <div className="grid gap-ds-6 md:grid-cols-3">
        <div className="space-y-ds-5 md:col-span-1">
          <DetailCard title={t('encounter.patient')}>
            <DetailRow label={t('encounters.patient')} value={patientName} full />
            <DetailRow label={t('add_patient.phone')} value={<span dir="ltr">{encounter.patient.phone}</span>} />
            <DetailRow label={t('encounters.date')} value={<span dir="ltr">{dateFmt(encounter.encounter_date)}</span>} />
            <DetailRow label={t('encounter.provider')} value={`${encounter.provider.first_name} ${encounter.provider.last_name}`} full />
            <DetailRow label={t('encounter.appointment')} value={encounter.appointment ? encounter.appointment.appointment_number : t('encounter.no_appointment')} full />
          </DetailCard>

          {form.banner && <Alert variant="error">{form.banner}</Alert>}

          {canUpdate && (
            <DetailCard title={t('common.actions')}>
              <div className="flex flex-col gap-ds-2 md:col-span-2">
                {isOpen && (
                  <Button isLoading={busy} onClick={() => setConfirmAction('complete')}>
                    <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                    {t('encounter.actions.complete')}
                  </Button>
                )}
                {isOpen && (
                  <Button variant="danger" onClick={() => setCancelOpen(true)}>
                    <XCircle className="h-4 w-4" aria-hidden="true" />
                    {t('encounter.actions.cancel')}
                  </Button>
                )}
                {encounter.status === 'completed' && (
                  <Button variant="secondary" isLoading={busy} onClick={() => setConfirmAction('reopen')}>
                    <RotateCcw className="h-4 w-4" aria-hidden="true" />
                    {t('encounter.actions.reopen')}
                  </Button>
                )}
                {isOpen && can('treatment_plans', 'write') && (
                  <Button variant="secondary" onClick={() => setPlanDialogOpen(true)}>
                    <ClipboardList className="h-4 w-4" aria-hidden="true" />
                    {t('encounter.plans.new_from_visit')}
                  </Button>
                )}
              </div>
            </DetailCard>
          )}

          <DetailCard title={t('encounter.follow_up')}>
            <div className="md:col-span-2 space-y-ds-3">
              <Checkbox
                label={t('encounter.follow_up_needed')}
                checked={followUp.follow_up_needed}
                disabled={!isOpen || !canUpdate}
                onChange={(e) => setFollowUp({ ...followUp, follow_up_needed: e.target.checked })}
              />
              {followUp.follow_up_needed && (
                <>
                  <Input type="date" name="follow_up_date" dir="ltr" label={t('encounter.follow_up_date')} value={followUp.follow_up_date} disabled={!isOpen || !canUpdate} error={form.fieldErrors.follow_up_date} onChange={(e) => setFollowUp({ ...followUp, follow_up_date: e.target.value })} />
                  <Textarea name="follow_up_notes" label={t('encounter.follow_up_notes')} value={followUp.follow_up_notes} disabled={!isOpen || !canUpdate} onChange={(e) => setFollowUp({ ...followUp, follow_up_notes: e.target.value })} rows={2} />
                </>
              )}
              {isOpen && canUpdate && (
                <div className="flex flex-wrap gap-ds-2">
                  <Button size="sm" variant="secondary" isLoading={busy} onClick={saveFollowUp}>{t('common.save')}</Button>
                  {followUp.follow_up_needed && (
                    <Button size="sm" variant="secondary" onClick={bookFollowUp}>
                      <CalendarPlus className="h-4 w-4" aria-hidden="true" />
                      {t('encounter.book_follow_up')}
                    </Button>
                  )}
                </div>
              )}
            </div>
          </DetailCard>
        </div>

        <div className="space-y-ds-5 md:col-span-2">
          <Card title={t('encounter.chief_complaint')}>
            <div className="space-y-ds-4 md:col-span-2">
              <Textarea name="chief_complaint" value={notes.chief_complaint} disabled={!isOpen || !canUpdate} onChange={(e) => setNotes({ ...notes, chief_complaint: e.target.value })} rows={2} />
              <Textarea name="clinical_notes" label={t('encounter.clinical_notes')} value={notes.clinical_notes} disabled={!isOpen || !canUpdate} onChange={(e) => setNotes({ ...notes, clinical_notes: e.target.value })} rows={3} />
              <Textarea name="examination_notes" label={t('encounter.examination_notes')} value={notes.examination_notes} disabled={!isOpen || !canUpdate} onChange={(e) => setNotes({ ...notes, examination_notes: e.target.value })} rows={3} />
              {isOpen && canUpdate && (
                <Button size="sm" isLoading={busy} onClick={saveNotes}>{t('encounter.save_notes')}</Button>
              )}
            </div>
          </Card>

          <Card
            title={t('encounter.diagnoses')}
            actions={
              isOpen && canUpdate && (
                <Button size="sm" onClick={() => setDiagnosisDialog({ open: true, item: null })}>
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  {t('encounter.add_diagnosis')}
                </Button>
              )
            }
          >
            <div className="md:col-span-2">
              {encounter.diagnoses.length === 0 ? (
                <EmptyState icon={<FileText />} title={t('encounter.no_diagnoses')} className="py-ds-4" />
              ) : (
                <Table>
                  <TableHead>
                    <TableRow>
                      <TableHeaderCell>{t('encounter.diagnosis.name')}</TableHeaderCell>
                      <TableHeaderCell>{t('encounter.diagnosis.type')}</TableHeaderCell>
                      <TableHeaderCell>{t('encounter.diagnosis.severity')}</TableHeaderCell>
                      {isOpen && canUpdate && <TableHeaderCell align="end">{t('common.actions')}</TableHeaderCell>}
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {encounter.diagnoses.map((d) => (
                      <TableRow key={d.id}>
                        <TableCell>{d.name}</TableCell>
                        <TableCell>{t(`encounter.diagnosis.type_${d.type}`)}</TableCell>
                        <TableCell>{d.severity ? t(`encounter.diagnosis.severity_${d.severity}`) : '—'}</TableCell>
                        {isOpen && canUpdate && (
                          <TableCell align="end">
                            <TableActions>
                              <Button variant="ghost" size="sm" onClick={() => setDiagnosisDialog({ open: true, item: d })}>{t('common.edit')}</Button>
                              <Button variant="ghost" size="sm" className="hover:text-danger" onClick={() => setRemoveDiagnosisId(d.id)}>
                                <Trash2 className="h-4 w-4" aria-hidden="true" />
                              </Button>
                            </TableActions>
                          </TableCell>
                        )}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </div>
          </Card>

          <Card
            title={t('encounter.procedures')}
            actions={
              isOpen && canUpdate && (
                <Button size="sm" onClick={() => setProcedureDialog({ open: true, item: null })}>
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  {t('encounter.add_procedure')}
                </Button>
              )
            }
          >
            <div className="md:col-span-2">
              {encounter.procedures.length === 0 ? (
                <EmptyState icon={<FileText />} title={t('encounter.no_procedures')} className="py-ds-4" />
              ) : (
                <Table>
                  <TableHead>
                    <TableRow>
                      <TableHeaderCell>{t('encounter.procedure.name')}</TableHeaderCell>
                      <TableHeaderCell>{t('encounter.procedure.quantity')}</TableHeaderCell>
                      <TableHeaderCell>{t('encounter.procedure.total')}</TableHeaderCell>
                      <TableHeaderCell>{t('encounter.procedure.status')}</TableHeaderCell>
                      {isOpen && canUpdate && <TableHeaderCell align="end">{t('common.actions')}</TableHeaderCell>}
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {encounter.procedures.map((p) => (
                      <TableRow key={p.id}>
                        <TableCell>
                          {p.name}
                          {canReadPlans && p.treatment_plan_id && (
                            <Badge variant="info" className="ms-ds-2">
                              {plans.find((plan) => plan.id === p.treatment_plan_id)?.plan_number ?? ''}
                            </Badge>
                          )}
                        </TableCell>
                        <TableCell className="tabular-nums">{p.quantity}</TableCell>
                        <TableCell><span dir="ltr">{p.total_price}</span></TableCell>
                        <TableCell><Badge variant={p.status === 'cancelled' ? 'danger' : 'success'}>{t(`encounter.procedure.status_${p.status}`)}</Badge></TableCell>
                        {isOpen && canUpdate && (
                          <TableCell align="end">
                            <TableActions>
                              <Button variant="ghost" size="sm" onClick={() => setProcedureDialog({ open: true, item: p })}>{t('common.edit')}</Button>
                            </TableActions>
                          </TableCell>
                        )}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </div>
          </Card>

          {canReadPlans && <EncounterPlansCard plans={plans} />}

          {(can('documents', 'read') || can('documents', 'upload')) && (
            <EncounterDocumentsCard patientId={encounter.patient.id} encounterId={encounter.id} encounterStatus={encounter.status} />
          )}
        </div>
      </div>

      <DiagnosisDialog
        open={diagnosisDialog.open}
        encounterId={encounter.id}
        diagnosis={diagnosisDialog.item}
        onClose={() => setDiagnosisDialog({ open: false, item: null })}
        onSaved={() => { setDiagnosisDialog({ open: false, item: null }); load(); }}
      />
      <ProcedureDialog
        open={procedureDialog.open}
        encounterId={encounter.id}
        patientId={encounter.patient.id}
        procedure={procedureDialog.item}
        onClose={() => setProcedureDialog({ open: false, item: null })}
        onSaved={() => { setProcedureDialog({ open: false, item: null }); load(); }}
      />

      <Modal
        open={dentalChartOpen}
        onClose={() => setDentalChartOpen(false)}
        title={t('encounter.dental_chart')}
        size="lg"
      >
        <DentalChartSection patientId={encounter.patient.id} encounterId={isOpen ? encounter.id : undefined} />
      </Modal>

      <Modal
        open={cancelOpen}
        onClose={() => setCancelOpen(false)}
        title={t('encounter.actions.cancel')}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCancelOpen(false)}>{t('common.cancel')}</Button>
            <Button variant="danger" isLoading={busy} onClick={cancel}>{t('encounter.actions.cancel')}</Button>
          </>
        }
      >
        <Textarea name="reason" required label={t('encounter.cancel_reason')} value={cancelReason} error={form.fieldErrors.reason} onChange={(e) => setCancelReason(e.target.value)} rows={2} />
      </Modal>

      <Modal
        open={confirmAction !== null}
        onClose={() => setConfirmAction(null)}
        title={t('common.confirm')}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmAction(null)}>{t('common.cancel')}</Button>
            <Button isLoading={busy} onClick={confirmAction === 'complete' ? complete : reopen}>{t('common.confirm')}</Button>
          </>
        }
      >
        <p className="text-md text-text">{confirmAction === 'complete' ? t('encounter.complete_confirm') : t('encounter.reopen_confirm')}</p>
      </Modal>

      <PlanFormDialog
        open={planDialogOpen}
        patientId={encounter.patient.id}
        encounterId={encounter.id}
        onClose={() => setPlanDialogOpen(false)}
        onSaved={() => setPlanDialogOpen(false)}
      />

      <Modal
        open={removeDiagnosisId !== null}
        onClose={() => setRemoveDiagnosisId(null)}
        title={t('common.confirm')}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setRemoveDiagnosisId(null)}>{t('common.cancel')}</Button>
            <Button variant="danger" onClick={removeDiagnosis}>{t('common.delete')}</Button>
          </>
        }
      >
        <p className="text-md text-text">{t('common.confirm')}</p>
      </Modal>
    </div>
  );
}
