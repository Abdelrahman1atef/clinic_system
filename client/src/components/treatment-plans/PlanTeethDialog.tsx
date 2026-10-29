import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import * as treatmentPlansApi from '../../api/treatment-plans';
import * as servicesApi from '../../api/services';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { Alert, Button, Input, Modal, Select } from '../ui';
import { SuggestedTextarea } from '../text-suggestions/SuggestedTextarea';
import type { Tooth } from '../../api/dental';
import { useCurrency } from '../../hooks/useCurrency';

export interface PlanTeethDialogProps {
  open: boolean;
  patientId: string;
  teeth: Tooth[];
  /** 018: the visit the chart is open in — a plan this dialog creates is linked to it. */
  encounterId?: string;
  onClose: () => void;
  onSaved: () => void;
}

const NEW = '__new__';

/**
 * 011 US7 (T063, FR-027) — plan one procedure for every selected tooth. Chains create plan -> add
 * phase -> `addItemsForTeeth`, remembering any plan/phase it created so a retry after a failed bulk
 * call reuses them instead of creating a second one.
 */
export function PlanTeethDialog({ open, patientId, teeth, encounterId, onClose, onSaved }: PlanTeethDialogProps) {
  const { t } = useTranslation();
  const units = useCurrency();
  const form = useFieldErrors();
  const [saving, setSaving] = useState(false);
  const [draftPlans, setDraftPlans] = useState<treatmentPlansApi.PlanSummary[]>([]);
  const [phases, setPhases] = useState<treatmentPlansApi.TreatmentPhase[]>([]);
  const [services, setServices] = useState<servicesApi.Service[]>([]);

  const [planChoice, setPlanChoice] = useState<string>(NEW);
  const [newPlanTitle, setNewPlanTitle] = useState('');
  const [phaseChoice, setPhaseChoice] = useState<string>(NEW);
  const [newPhaseName, setNewPhaseName] = useState('');
  const [serviceId, setServiceId] = useState('');
  const [discount, setDiscount] = useState('0');
  const [notes, setNotes] = useState('');

  // Ids of a plan/phase this dialog has already created, so a retry never creates a second one.
  const [createdPlanId, setCreatedPlanId] = useState<string | null>(null);
  const [createdPhaseId, setCreatedPhaseId] = useState<string | null>(null);
  // 014 P3 (S011-5): a plan chosen for the user (the only draft) also gets its last phase chosen.
  const autoPickedPlan = useRef<string | null>(null);

  useEffect(() => {
    if (!open) return;
    form.reset();
    setPlanChoice(NEW);
    setNewPlanTitle('');
    setPhaseChoice(NEW);
    setNewPhaseName('');
    setServiceId('');
    setDiscount('0');
    setNotes('');
    setCreatedPlanId(null);
    setCreatedPhaseId(null);
    setPhases([]);
    treatmentPlansApi
      .listForPatient(patientId)
      .then((r) => {
        const drafts = r.items.filter((p): p is treatmentPlansApi.PlanSummary => p.status === 'draft');
        setDraftPlans(drafts);
        if (drafts.length === 1) {
          autoPickedPlan.current = drafts[0].id;
          setPlanChoice(drafts[0].id);
        }
      })
      .catch(() => setDraftPlans([]));
    servicesApi.list().then((r) => setServices(r.items)).catch(() => setServices([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, patientId]);

  useEffect(() => {
    if (planChoice === NEW || !open) {
      setPhases([]);
      setPhaseChoice(NEW);
      return;
    }
    const auto = autoPickedPlan.current === planChoice;
    autoPickedPlan.current = null;
    treatmentPlansApi
      .get(planChoice)
      .then((plan) => {
        setPhases(plan.phases);
        const last = [...(plan.phases ?? [])].sort((a, b) => a.sort_order - b.sort_order).at(-1);
        if (auto && last) setPhaseChoice(last.id);
      })
      .catch(() => setPhases([]));
    setPhaseChoice(NEW);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planChoice, open]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    form.reset();
    try {
      let planId = planChoice !== NEW ? planChoice : createdPlanId;
      if (!planId) {
        const created = await treatmentPlansApi.create({ patient_id: patientId, title: newPlanTitle, ...(encounterId ? { encounter_id: encounterId } : {}) });
        planId = created.id;
        setCreatedPlanId(created.id);
      }

      let phaseId = phaseChoice !== NEW ? phaseChoice : createdPhaseId;
      if (!phaseId) {
        const created = await treatmentPlansApi.addPhase(planId, { name: newPhaseName });
        phaseId = created.id;
        setCreatedPhaseId(created.id);
      }

      await treatmentPlansApi.addItemsForTeeth(phaseId, {
        service_id: serviceId,
        tooth_numbers: teeth.map((tooth) => tooth.tooth_number),
        discount: discount !== '' ? Number(discount) : undefined,
        notes: notes || undefined,
      });
      onSaved();
    } catch (err) {
      form.setFromError(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={teeth.length === 1 ? t('dental.planned.dialog.title_one') : t('dental.planned.dialog.title', { count: teeth.length })}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" form="plan-teeth-form" isLoading={saving}>{t('dental.planned.dialog.submit')}</Button>
        </>
      }
    >
      <form id="plan-teeth-form" onSubmit={submit} className="space-y-ds-4" noValidate>
        {form.banner && <Alert variant="error">{form.banner}</Alert>}
        <p className="text-sm text-text-secondary">{t('dental.planned.dialog.hint')}</p>

        <Select
          name="plan_id"
          label={t('dental.planned.dialog.plan')}
          value={planChoice}
          onChange={(e) => setPlanChoice(e.target.value)}
          options={[{ value: NEW, label: t('dental.planned.dialog.new_plan') }, ...draftPlans.map((p) => ({ value: p.id, label: `${p.plan_number} — ${p.title}` }))]}
        />
        {planChoice === NEW && (
          <Input
            name="new_plan_title"
            required
            label={t('dental.planned.dialog.new_plan_title')}
            value={newPlanTitle}
            error={form.fieldErrors.title}
            onChange={(e) => setNewPlanTitle(e.target.value)}
          />
        )}

        <Select
          name="phase_id"
          label={t('dental.planned.dialog.phase')}
          value={phaseChoice}
          onChange={(e) => setPhaseChoice(e.target.value)}
          options={[{ value: NEW, label: t('dental.planned.dialog.new_phase') }, ...phases.map((p) => ({ value: p.id, label: `${p.phase_number}. ${p.name}` }))]}
        />
        {phaseChoice === NEW && (
          <Input
            name="new_phase_name"
            required
            label={t('dental.planned.dialog.new_phase_name')}
            value={newPhaseName}
            error={form.fieldErrors.name}
            onChange={(e) => setNewPhaseName(e.target.value)}
          />
        )}

        <Select
          name="service_id"
          required
          label={t('dental.planned.dialog.service')}
          value={serviceId}
          error={form.fieldErrors.service_id}
          onChange={(e) => setServiceId(e.target.value)}
          options={[{ value: '', label: '—' }, ...services.map((s) => ({ value: s.id, label: `${s.name} (${s.default_price})` }))]}
        />
        <Input
          type="number" name="discount" dir="ltr" min={0} step={units.step}
          label={t('dental.planned.dialog.discount')} value={discount} error={form.fieldErrors.discount}
          onChange={(e) => setDiscount(e.target.value)}
        />
        <SuggestedTextarea suggestions="plan_notes" name="notes" label={t('dental.planned.dialog.notes')} value={notes} onValueChange={setNotes} rows={2} />
      </form>
    </Modal>
  );
}

export default PlanTeethDialog;
