import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import * as encountersApi from '../../api/encounters';
import * as servicesApi from '../../api/services';
import * as dentalApi from '../../api/dental';
import * as treatmentPlansApi from '../../api/treatment-plans';
import { ApiError } from '../../api/client';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { usePermissions } from '../../hooks/usePermissions';
import { useToothLabelMode } from '../../hooks/useToothLabelMode';
import { Alert, Button, Checkbox, Input, Modal, Select, Textarea } from '../ui';
import SurfacePicker from '../dental/SurfacePicker';
import ToothNumberInput from '../dental/ToothNumberInput';
import PickOnChartButton from '../dental/picker/PickOnChartButton';
import ToothPickerPanel from '../dental/picker/ToothPickerPanel';
import { isValidToothNumber, surfacesFor } from '../dental/teeth';
import { conditionName } from '../dental/chartText';
import { DENTAL_PROCEDURE_KINDS, type InitialTooth } from '../dental/work';

export interface ProcedureDialogProps {
  open: boolean;
  encounterId: string;
  patientId: string;
  /** 016 FR-019: presets the picker's dentition (unknown → adult). */
  patientDateOfBirth?: string | null;
  procedure: encountersApi.Procedure | null;
  onClose: () => void;
  /** `again` (014 S009-4): the user chose *Save and add another* — the dialog stays open with a fresh form. */
  onSaved: (procedure: encountersApi.Procedure, options?: { again?: boolean }) => void;
  /** 014 P5 (S011-3): a new procedure started from a planned item — pre-filled and linked to it. */
  initialPlannedItem?: treatmentPlansApi.PlannedProcedureView | null;
  /** 015 R13 (S010-3): a new procedure started with *Treat* on a condition — tooth, surfaces, kind and resolved conditions filled in. */
  initialTooth?: InitialTooth | null;
}

/** Spec §9 rule 6: pick a service to snapshot name/price (overridable) or go fully custom. */
export function ProcedureDialog({ open, encounterId, patientId, patientDateOfBirth, procedure, onClose, onSaved, initialPlannedItem, initialTooth }: ProcedureDialogProps) {
  const { t } = useTranslation();
  const { can } = usePermissions();
  const [labelMode] = useToothLabelMode();
  const form = useFieldErrors();
  const [saving, setSaving] = useState(false);
  // 013 B010-1: typed text that is not a tooth in the chart's notation — never saved as some other tooth.
  const [toothInvalid, setToothInvalid] = useState(false);
  // 016 US3: *Pick on chart* swaps the body for the tooth picker; every form value stays in `draft`.
  const [picking, setPicking] = useState(false);
  // 013 B009-5: cancelling a procedure recorded by mistake is confirmed inside this dialog (modals do not stack).
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  // 014 P6 (S009-4): bumped after *Save and add another* so the form starts over while the dialog stays open.
  const [resetKey, setResetKey] = useState(0);
  const [services, setServices] = useState<servicesApi.Service[]>([]);
  const [teeth, setTeeth] = useState<dentalApi.Tooth[]>([]);
  const [draft, setDraft] = useState({
    service_id: '', name: '', description: '', tooth_number: '', tooth_surface: [] as string[], quantity: 1, unit_price: '', discount: '0', notes: '',
    kind: 'other' as dentalApi.DentalProcedureKind, material: '', shade: '', resolves_condition_ids: [] as string[],
  });

  // ---- treatment-plan link (011 US3, T040) -----------------------------------------------------
  const canLinkPlan = can('treatment_plans', 'write');
  const [linkablePlans, setLinkablePlans] = useState<treatmentPlansApi.LinkablePlan[]>([]);
  const [allPlans, setAllPlans] = useState<treatmentPlansApi.PlanSummary[]>([]);
  const [plannedProcedureId, setPlannedProcedureId] = useState('');
  const initialPlannedProcedureId = procedure?.planned_procedure_id ?? '';

  useEffect(() => {
    servicesApi.list().then((r) => setServices(r.items)).catch(() => setServices([]));
  }, []);

  useEffect(() => {
    if (!canLinkPlan || !open) {
      setLinkablePlans([]);
      setAllPlans([]);
      return;
    }
    treatmentPlansApi
      .listForPatient(patientId, { linkable: true })
      .then((r) => setLinkablePlans(r.items as treatmentPlansApi.LinkablePlan[]))
      .catch(() => setLinkablePlans([]));
    // Only needed to label an already-linked (completed) item that fell out of the linkable list.
    if (procedure?.planned_procedure_id) {
      treatmentPlansApi.listForPatient(patientId).then((r) => setAllPlans(r.items as treatmentPlansApi.PlanSummary[])).catch(() => setAllPlans([]));
    } else {
      setAllPlans([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canLinkPlan, open, patientId, resetKey]);

  useEffect(() => {
    setPicking(false);
  }, [open]);

  useEffect(() => {
    form.reset();
    setToothInvalid(false);
    setConfirmingCancel(false);
    setDraft(
      procedure
        ? {
            service_id: procedure.service_id ?? '', name: procedure.name, description: procedure.description ?? '',
            tooth_number: procedure.tooth_number != null ? String(procedure.tooth_number) : '', tooth_surface: procedure.tooth_surface ?? [],
            quantity: procedure.quantity, unit_price: procedure.unit_price, discount: procedure.discount, notes: procedure.notes ?? '',
            kind: procedure.dental?.kind ?? 'other', material: procedure.dental?.material ?? '', shade: procedure.dental?.shade ?? '', resolves_condition_ids: [],
          }
        : {
            service_id: initialPlannedItem?.service_id ?? '', name: initialPlannedItem?.name ?? '', description: '',
            tooth_number: initialPlannedItem?.tooth_number != null ? String(initialPlannedItem.tooth_number) : initialTooth ? String(initialTooth.tooth_number) : '',
            tooth_surface: initialPlannedItem?.tooth_surfaces ?? initialTooth?.surfaces ?? [], quantity: 1, unit_price: initialPlannedItem?.estimated_price ?? '',
            discount: initialPlannedItem?.discount ?? '0', notes: '',
            kind: initialPlannedItem?.dental_kind ?? initialTooth?.kind ?? 'other', material: '', shade: '',
            resolves_condition_ids: initialTooth?.resolves_condition_ids ?? [],
          }
    );
    setPlannedProcedureId(procedure?.planned_procedure_id ?? (initialPlannedItem?.id ?? ''));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [procedure, open, resetKey]);

  const plannedItemOptions = useMemo(() => {
    const opts = [{ value: '', label: t('encounter.procedure.from_plan_none') }];
    for (const plan of linkablePlans) {
      for (const item of plan.open_items) {
        const tooth = item.tooth_number ? ` · #${item.tooth_number}${item.tooth_surfaces.length ? ` (${item.tooth_surfaces.join(', ')})` : ''}` : '';
        opts.push({ value: item.id, label: `${plan.plan_number} · ${item.name}${tooth}` });
      }
    }
    if (initialPlannedProcedureId && !opts.some((o) => o.value === initialPlannedProcedureId)) {
      const planNumber = allPlans.find((p) => p.id === procedure?.treatment_plan_id)?.plan_number ?? '';
      const tooth = procedure?.tooth_number ? ` · #${procedure.tooth_number}` : '';
      opts.push({ value: initialPlannedProcedureId, label: `${planNumber} · ${procedure?.name ?? ''}${tooth}` });
    }
    return opts;
  }, [linkablePlans, allPlans, initialPlannedProcedureId, procedure, t]);

  const pickPlannedItem = (id: string) => {
    setPlannedProcedureId(id);
    if (!id) return;
    const item = linkablePlans.flatMap((p) => p.open_items).find((i) => i.id === id);
    if (!item) return;
    setDraft((d) => ({
      ...d,
      service_id: item.service_id ?? '',
      name: item.name,
      unit_price: item.estimated_price,
      discount: item.discount,
      quantity: 1,
      tooth_number: item.tooth_number != null ? String(item.tooth_number) : '',
      tooth_surface: item.tooth_surfaces,
      kind: item.dental_kind ?? 'other',
    }));
  };

  const canResolveConditions = open && can('dental_chart', 'write') && draft.tooth_number !== '';

  useEffect(() => {
    if (!canResolveConditions) {
      setTeeth([]);
      return;
    }
    dentalApi
      .getChart(patientId)
      .then((chart) => (chart ? dentalApi.listTeeth(chart.id) : []))
      .then(setTeeth)
      .catch(() => setTeeth([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canResolveConditions, patientId]);

  const selectedTooth = teeth.find((tooth) => String(tooth.tooth_number) === draft.tooth_number);
  const resolvableConditions = selectedTooth?.conditions.filter((c) => c.status !== 'treated') ?? [];

  const toggleResolveCondition = (id: string) =>
    setDraft((d) => ({ ...d, resolves_condition_ids: d.resolves_condition_ids.includes(id) ? d.resolves_condition_ids.filter((x) => x !== id) : [...d.resolves_condition_ids, id] }));

  const total = useMemo(() => {
    const subtotal = (Number(draft.unit_price) || 0) * (Number(draft.quantity) || 0);
    const discount = Number(draft.discount) || 0;
    return Math.max(subtotal - discount, 0).toFixed(2);
  }, [draft.unit_price, draft.quantity, draft.discount]);

  const pickService = (id: string) => {
    const service = services.find((s) => s.id === id);
    setDraft((d) => ({
      ...d,
      service_id: id,
      name: service ? service.name : d.name,
      unit_price: service ? service.price : d.unit_price,
      kind: service ? (service.dental_kind ?? 'other') : d.kind,
    }));
  };

  const toothNumber = Number(draft.tooth_number);
  const validTooth = draft.tooth_number !== '' && isValidToothNumber(toothNumber);

  // Surfaces belong to a tooth: keep only those that exist on the new tooth (the API refuses others).
  const changeTooth = (value: string) => {
    const next = Number(value);
    setDraft((d) => {
      const allowed = value !== '' && isValidToothNumber(next) ? new Set<string>(surfacesFor(next)) : new Set<string>();
      return { ...d, tooth_number: value, tooth_surface: d.tooth_surface.filter((s) => allowed.has(s)) };
    });
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void save(false);
  };

  const save = async (again: boolean) => {
    form.reset();
    if (toothInvalid) {
      form.setFromError(new ApiError(400, t('errors.validation_failed'), { tooth_number: t('dental.tooth_input.invalid', { notation: t(`dental.label_mode.${labelMode}`) }) }));
      return;
    }
    setSaving(true);
    try {
      // Always sent with a tooth: the server keeps stored dental fields when `dental` is absent (research R27).
      const hasDental = draft.tooth_number !== '';
      const input: encountersApi.ProcedureInput = {
        service_id: draft.service_id || undefined,
        name: draft.name || undefined,
        description: draft.description || undefined,
        tooth_number: draft.tooth_number ? Number(draft.tooth_number) : null,
        tooth_surface: validTooth ? draft.tooth_surface : [],
        quantity: Number(draft.quantity) || 1,
        unit_price: draft.unit_price,
        discount: draft.discount,
        notes: draft.notes || undefined,
        ...(canLinkPlan && plannedProcedureId !== initialPlannedProcedureId
          ? { planned_procedure_id: plannedProcedureId || null }
          : {}),
        ...(hasDental
          ? {
              dental: {
                kind: draft.kind,
                material: draft.material || undefined,
                shade: draft.shade || undefined,
                resolves_condition_ids: draft.resolves_condition_ids.length ? draft.resolves_condition_ids : undefined,
              },
            }
          : {}),
      };
      const saved = procedure ? await encountersApi.updateProcedure(procedure.id, input) : await encountersApi.addProcedure(encounterId, input);
      onSaved(saved, { again });
      if (again) setResetKey((k) => k + 1);
    } catch (err) {
      form.setFromError(err);
    } finally {
      setSaving(false);
    }
  };

  const cancelProcedure = async () => {
    if (!procedure) return;
    setSaving(true);
    form.reset();
    try {
      // Status only: the server keeps the stored dental fields and reverts linked plan/chart work (§10 rule 5, §11 rule 15).
      onSaved(await encountersApi.updateProcedure(procedure.id, { status: 'cancelled' }));
    } catch (err) {
      form.setFromError(err);
      setConfirmingCancel(false);
    } finally {
      setSaving(false);
    }
  };

  const canCancel = !!procedure && procedure.status !== 'cancelled';

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={procedure ? t('common.edit') : t('encounter.add_procedure')}
      size="lg"
      footer={
        picking ? undefined : confirmingCancel ? (
          <>
            <Button variant="secondary" onClick={() => setConfirmingCancel(false)}>{t('encounter.procedure.keep')}</Button>
            <Button variant="danger" isLoading={saving} onClick={cancelProcedure}>{t('encounter.procedure.cancel_action')}</Button>
          </>
        ) : (
          <>
            {canCancel && (
              <Button variant="danger" className="me-auto" onClick={() => setConfirmingCancel(true)}>
                {t('encounter.procedure.cancel_action')}
              </Button>
            )}
            <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
            {!procedure && (
              <Button variant="secondary" disabled={saving} onClick={() => void save(true)}>{t('common.save_and_add_another')}</Button>
            )}
            <Button type="submit" form="procedure-form" isLoading={saving}>{t('common.save')}</Button>
          </>
        )
      }
    >
      {picking && (
        <ToothPickerPanel
          mode="single"
          value={validTooth ? [toothNumber] : []}
          teeth={teeth.length > 0 ? teeth : undefined}
          patientId={patientId}
          patientDateOfBirth={patientDateOfBirth}
          onConfirm={([n]) => {
            setToothInvalid(false);
            changeTooth(String(n));
            setPicking(false);
          }}
          onCancel={() => setPicking(false)}
        />
      )}
      <form hidden={picking} id="procedure-form" onSubmit={submit} className="space-y-ds-4" noValidate>
        {form.banner && <Alert variant="error">{form.banner}</Alert>}
        {confirmingCancel && <Alert variant="warning">{t('encounter.procedure.cancel_confirm')}</Alert>}
        {canLinkPlan && (
          <Select
            name="planned_procedure_id"
            label={t('encounter.procedure.from_plan')}
            value={plannedProcedureId}
            error={form.fieldErrors.planned_procedure_id}
            onChange={(e) => pickPlannedItem(e.target.value)}
            options={plannedItemOptions}
          />
        )}
        <Select
          name="service_id"
          label={t('encounter.procedure.service')}
          value={draft.service_id}
          onChange={(e) => pickService(e.target.value)}
          options={[{ value: '', label: t('encounter.procedure.custom') }, ...services.map((s) => ({ value: s.id, label: `${s.name} (${s.price})` }))]}
        />
        <div className="grid grid-cols-1 gap-ds-4 md:grid-cols-2">
          <Input name="name" required label={t('encounter.procedure.name')} value={draft.name} error={form.fieldErrors.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          <Input type="number" name="unit_price" required dir="ltr" min={0} step="0.01" label={t('encounter.procedure.unit_price')} value={draft.unit_price} error={form.fieldErrors.unit_price} onChange={(e) => setDraft({ ...draft, unit_price: e.target.value })} />
          <Input type="number" name="quantity" dir="ltr" min={1} label={t('encounter.procedure.quantity')} value={draft.quantity} error={form.fieldErrors.quantity} onChange={(e) => setDraft({ ...draft, quantity: Number(e.target.value) || 1 })} />
          <Input type="number" name="discount" dir="ltr" min={0} step="0.01" label={t('encounter.procedure.discount')} value={draft.discount} error={form.fieldErrors.discount} onChange={(e) => setDraft({ ...draft, discount: e.target.value })} />
          <div className="flex items-end gap-ds-2">
            <div className="min-w-0 flex-1">
              <ToothNumberInput
                label={t('encounter.procedure.tooth_number')}
                value={draft.tooth_number === '' ? null : Number(draft.tooth_number)}
                error={form.fieldErrors.tooth_number}
                onChange={(n, invalid) => {
                  setToothInvalid(invalid);
                  changeTooth(n == null ? '' : String(n));
                }}
              />
            </div>
            <PickOnChartButton onClick={() => setPicking(true)} />
          </div>
        </div>
        {validTooth && (
          <SurfacePicker
            toothNumber={toothNumber}
            value={draft.tooth_surface}
            onChange={(tooth_surface) => setDraft((d) => ({ ...d, tooth_surface }))}
            conditions={selectedTooth?.conditions}
            label={t('encounter.procedure.tooth_surface')}
            error={form.fieldErrors.tooth_surface}
          />
        )}
        {validTooth && (
          <div>
            <Select
              name="kind"
              label={t('dental.procedure_fields.kind')}
              value={draft.kind}
              error={form.fieldErrors['dental.kind']}
              onChange={(e) => setDraft({ ...draft, kind: e.target.value as dentalApi.DentalProcedureKind })}
              options={DENTAL_PROCEDURE_KINDS.map((kind) => ({ value: kind, label: t(`dental.procedure_kind.${kind}`) }))}
            />
            {(draft.kind === 'extraction' || draft.kind === 'implant') && (
              <p className="mt-ds-1 text-sm text-text-secondary" data-testid="procedure-kind-hint">
                {t(`dental.procedure_fields.kind_hint_${draft.kind}`)}
              </p>
            )}
          </div>
        )}
        {draft.tooth_number !== '' && (
          <div className="grid grid-cols-1 gap-ds-4 md:grid-cols-2">
            <Input name="material" label={t('dental.procedure_fields.material')} value={draft.material} onChange={(e) => setDraft({ ...draft, material: e.target.value })} />
            <Input name="shade" dir="ltr" label={t('dental.procedure_fields.shade')} value={draft.shade} onChange={(e) => setDraft({ ...draft, shade: e.target.value })} />
          </div>
        )}
        {canResolveConditions && resolvableConditions.length > 0 && (
          <div>
            <p className="mb-ds-1 text-sm font-medium text-text">{t('dental.procedure_fields.resolves_conditions')}</p>
            <div className="flex flex-col gap-ds-2">
              {resolvableConditions.map((c) => (
                <Checkbox
                  key={c.id}
                  label={`${conditionName(c, t)} (${t(`dental.condition_status.${c.status}`)})`}
                  checked={draft.resolves_condition_ids.includes(c.id)}
                  onChange={() => toggleResolveCondition(c.id)}
                />
              ))}
            </div>
          </div>
        )}
        <Textarea name="description" label={t('encounter.procedure.description')} value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} rows={2} />
        <Textarea name="notes" label={t('encounter.procedure.notes')} value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} rows={2} />
        <p className="text-md font-semibold text-text" data-testid="procedure-total">
          {t('encounter.procedure.total')}: <span dir="ltr">{total}</span>
        </p>
      </form>
    </Modal>
  );
}

export default ProcedureDialog;
