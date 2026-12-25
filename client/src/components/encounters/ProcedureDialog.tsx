import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import * as encountersApi from '../../api/encounters';
import * as servicesApi from '../../api/services';
import * as dentalApi from '../../api/dental';
import * as treatmentPlansApi from '../../api/treatment-plans';
import * as costsApi from '../../api/additional-costs';
import { isApiError } from '../../api/client';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { usePermissions } from '../../hooks/usePermissions';
import { useToothLabelMode } from '../../hooks/useToothLabelMode';
import { Alert, Badge, Button, Checkbox, Combobox, Input, Modal, Select } from '../ui';
import { SuggestedTextarea } from '../text-suggestions/SuggestedTextarea';
import { warningKey } from '../billing/status';
import SurfacePicker from '../dental/SurfacePicker';
import ToothNumberInput from '../dental/ToothNumberInput';
import ToothNumbersInput from '../dental/ToothNumbersInput';
import PickOnChartButton from '../dental/picker/PickOnChartButton';
import ToothPickerPanel from '../dental/picker/ToothPickerPanel';
import { TEETH, isValidToothNumber, surfacesFor, surfacesOnTooth, toothLabel, toothLabelOf, toothWithSurfacesOf } from '../dental/teeth';
import { conditionName } from '../dental/chartText';
import { COVERED_TEETH_KINDS, PARAPULPAL_PIN_KINDS, kindOfferedOn, materialsFor, normaliseCoveredTeeth, type DentalMaterial } from '../dental/rules';
import { DENTAL_PROCEDURE_KINDS, type InitialTooth } from '../dental/work';
import { useEntitlements } from '../../hooks/useEntitlements';
import DermSettingsSection from '../derm/DermSettingsSection';
import { useCurrency } from '../../hooks/useCurrency';
import { plainAmount } from '../../utils/currencyUnits';
import { formatMoney } from '../../utils/money';
import { DiagnosisPicker, autoPickDiagnosis } from './DiagnosisPicker';

const isSpanning = (kind: string) => (COVERED_TEETH_KINDS as readonly string[]).includes(kind);
const takesPin = (kind: string) => (PARAPULPAL_PIN_KINDS as readonly string[]).includes(kind);

export interface ProcedureDialogProps {
  open: boolean;
  encounterId: string;
  patientId: string;
  /** 016 FR-019: presets the picker's dentition (unknown → adult). */
  patientDateOfBirth?: string | null;
  procedure: encountersApi.Procedure | null;
  onClose: () => void;
  /** `again` (014 S009-4): the user chose *Save and add another* — the dialog stays open with a fresh form.
   * `partial` (owner 2026-10-23): one of several teeth was saved and the dialog stays open for the rest. */
  onSaved: (procedure: encountersApi.Procedure, options?: { again?: boolean; partial?: boolean }) => void;
  /** 014 P5 (S011-3): a new procedure started from a planned item — pre-filled and linked to it. */
  initialPlannedItem?: treatmentPlansApi.PlannedProcedureView | null;
  /** 015 R13 (S010-3): a new procedure started with *Treat* on a condition — tooth, surfaces, kind and resolved conditions filled in. */
  initialTooth?: InitialTooth | null;
  /** 051 (MVP v1.49 §9 rule 26): this visit's findings — its diagnoses are offered for *For diagnosis* first. */
  diagnoses?: encountersApi.Diagnosis[];
  /** 051: the patient's diagnoses of other visits the reader may link (the visit detail's `earlier_diagnoses`). */
  earlierDiagnoses?: encountersApi.EarlierDiagnosis[];
  /** 051: the clinic's *Services need a diagnosis* — a new service is not saved without a link. */
  diagnosisRequired?: boolean;
  /** 051: a diagnosis recorded from the dialog — the page adds it to the visit's findings. */
  onDiagnosisAdded?: (diagnosis: encountersApi.Diagnosis) => void;
  /** 051: *Open Diagnosis* — the page closes the dialog and opens the visit's *Diagnosis* section. */
  onOpenDiagnosis?: () => void;
}

const NO_DIAGNOSES: encountersApi.Diagnosis[] = [];
const NO_EARLIER: encountersApi.EarlierDiagnosis[] = [];

/** Spec §9 rule 6: pick a service to snapshot name/price (overridable) or go fully custom. */
export function ProcedureDialog({
  open, encounterId, patientId, patientDateOfBirth, procedure, onClose, onSaved, initialPlannedItem, initialTooth,
  diagnoses = NO_DIAGNOSES, earlierDiagnoses = NO_EARLIER, diagnosisRequired = false, onDiagnosisAdded, onOpenDiagnosis,
}: ProcedureDialogProps) {
  const { t, i18n } = useTranslation();
  const units = useCurrency();
  const { can } = usePermissions();
  const { hasModule } = useEntitlements();
  const [labelMode] = useToothLabelMode();
  const form = useFieldErrors();
  const [saving, setSaving] = useState(false);
  /**
   * 079 #146 (T127): the submission's `Idempotency-Key`. One per dialog session and one per tooth line, so a retry after a lost answer
   * replays the line it created instead of billing the work twice - and a genuinely new submission gets a new key, which is what makes a
   * reused key with different details a 409 rather than the wrong line on the bill.
   */
  const submissionKey = useRef<string>(crypto.randomUUID());
  /** 079 #146 (T127, §6.4): the save may have landed - no answer came back. Said plainly, and the retry keeps the same key. */
  const [unconfirmed, setUnconfirmed] = useState(false);
  // 013 B010-1: typed text that is not a tooth in the chart's notation — never saved as some other tooth.
  const [toothInvalid, setToothInvalid] = useState(false);
  // 016 US3: *Pick on chart* swaps the body for the tooth picker; every form value stays in `draft`. 021 US6: the
  // covered teeth of a denture or bar are picked the same way, several at once.
  const [picking, setPicking] = useState<false | 'tooth' | 'covered'>(false);
  // 021 US6 (MVP v1.16 §10 rule 19): a save that went through with contradictions shows them before handing back.
  const [savedWithWarnings, setSavedWithWarnings] = useState<{ saved: encountersApi.Procedure; again: boolean } | null>(null);
  // 013 B009-5: cancelling a procedure recorded by mistake is confirmed inside this dialog (modals do not stack).
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  // 014 P6 (S009-4): bumped after *Save and add another* so the form starts over while the dialog stays open.
  const [resetKey, setResetKey] = useState(0);
  const [services, setServices] = useState<servicesApi.Service[]>([]);
  const [teeth, setTeeth] = useState<dentalApi.Tooth[]>([]);
  const [draft, setDraft] = useState({
    service_id: '', name: '', description: '', tooth_number: '', tooth_surface: [] as string[], quantity: 1, unit_price: '', discount: '0', notes: '',
    kind: 'other' as dentalApi.DentalProcedureKind, material: '', shade: '', resolves_condition_ids: [] as string[],
    // 021 US6 (MVP v1.16 §10 rule 15): the listed material, the pin of a filling, the teeth spanning work covers.
    material_code: '' as DentalMaterial | '', parapulpal_pin: false, covered_teeth: [] as number[],
    // Owner 2026-10-23: a new procedure may name several teeth — `tooth_number` is the first, these the rest.
    more_teeth: [] as number[],
  });
  // Owner 2026-10-23: the teeth a failed multi-tooth save had already recorded (they leave the field).
  const [savedSome, setSavedSome] = useState<number[]>([]);
  // 051 (MVP v1.49 §9 rule 26): the diagnosis the service treats — pre-picked until the user chooses one themselves.
  const [diagnosisId, setDiagnosisId] = useState('');
  const [diagnosisTouched, setDiagnosisTouched] = useState(false);
  // 058 (MVP v1.58 US4): emergency work recorded before its additional cost is approved - the patient's requests still pending.
  const [costRequestId, setCostRequestId] = useState('');
  const [pendingCosts, setPendingCosts] = useState<costsApi.AdditionalCost[]>([]);
  const visitDiagnoses = useMemo(() => diagnoses.filter((d) => d.kind === 'diagnosis'), [diagnoses]);
  // FR-038: free-text material recorded before 021 on another kind — shown as recorded and kept.
  const legacyMaterial = procedure?.dental && procedure.dental.kind !== 'other' ? (procedure.dental.material ?? '') : '';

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
    setSavedWithWarnings(null);
  }, [open]);

  useEffect(() => {
    form.reset();
    setToothInvalid(false);
    setConfirmingCancel(false);
    setSavedWithWarnings(null);
    setSavedSome([]);
    setDraft(
      procedure
        ? {
            service_id: procedure.service_id ?? '', name: procedure.name, description: procedure.description ?? '',
            tooth_number: procedure.tooth_number != null ? String(procedure.tooth_number) : '', tooth_surface: procedure.tooth_surface ?? [],
            quantity: procedure.quantity, unit_price: procedure.unit_price, discount: procedure.discount, notes: procedure.notes ?? '',
            kind: procedure.dental?.kind ?? 'other', material: procedure.dental?.material ?? '', shade: procedure.dental?.shade ?? '', resolves_condition_ids: [],
            material_code: procedure.dental?.material_code ?? '', parapulpal_pin: procedure.dental?.parapulpal_pin ?? false,
            covered_teeth: procedure.dental?.covered_teeth ?? [], more_teeth: [],
          }
        : {
            service_id: initialPlannedItem?.service_id ?? '', name: initialPlannedItem?.name ?? '', description: '',
            tooth_number: initialPlannedItem?.tooth_number != null ? String(initialPlannedItem.tooth_number) : initialTooth ? String(initialTooth.tooth_number) : '',
            tooth_surface: initialPlannedItem?.tooth_surfaces ?? initialTooth?.surfaces ?? [], quantity: 1, unit_price: initialPlannedItem?.estimated_price ?? '',
            discount: initialPlannedItem?.discount ?? '0', notes: '',
            kind: initialPlannedItem?.dental_kind ?? initialTooth?.kind ?? 'other', material: '', shade: '',
            resolves_condition_ids: initialTooth?.resolves_condition_ids ?? [],
            material_code: '', parapulpal_pin: false, covered_teeth: [], more_teeth: [],
          }
    );
    setPlannedProcedureId(procedure?.planned_procedure_id ?? (initialPlannedItem?.id ?? ''));
    setDiagnosisId(procedure?.diagnosis_id ?? '');
    setDiagnosisTouched(!!procedure);
    setCostRequestId(procedure?.additional_cost_request_id ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [procedure, open, resetKey]);

  // 058: a new procedure may name a pending additional cost of this patient (the doctor who asked, an Owner); nothing is shown without one.
  useEffect(() => {
    if (!open || procedure || !can('additional_costs', 'request')) {
      setPendingCosts([]);
      return;
    }
    let live = true;
    void Promise.all([
      costsApi.queue({ patient_id: patientId, status: 'pending_patient_consent', take: 50 }),
      costsApi.queue({ patient_id: patientId, status: 'pending_financial_approval', take: 50 }),
    ])
      .then(([consent, finance]) => live && setPendingCosts([...consent.items, ...finance.items]))
      .catch(() => live && setPendingCosts([]));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, patientId, procedure?.id]);

  const plannedItemOptions = useMemo(() => {
    const opts = [{ value: '', label: t('encounter.procedure.from_plan_none') }];
    for (const plan of linkablePlans) {
      for (const item of plan.open_items) {
        const tooth = item.tooth_number ? ` · ${toothWithSurfacesOf(item.tooth_number, item.tooth_surfaces, labelMode)}` : '';
        opts.push({ value: item.id, label: `${plan.plan_number} · ${item.name}${tooth}` });
      }
    }
    if (initialPlannedProcedureId && !opts.some((o) => o.value === initialPlannedProcedureId)) {
      const planNumber = allPlans.find((p) => p.id === procedure?.treatment_plan_id)?.plan_number ?? '';
      const tooth = procedure?.tooth_number ? ` · ${toothLabelOf(procedure.tooth_number, labelMode)}` : '';
      opts.push({ value: initialPlannedProcedureId, label: `${planNumber} · ${procedure?.name ?? ''}${tooth}` });
    }
    return opts;
  }, [linkablePlans, allPlans, initialPlannedProcedureId, procedure, labelMode, t]);

  const serviceMatches = (query: string) => {
    const fold = (value: string) => value.normalize('NFKC').toLocaleLowerCase(i18n.language);
    const needle = fold(query.trim());
    return services
      .filter((service) => !needle || [service.name, service.name_ar, service.code, service.catalogue_code]
        .some((value) => fold(value ?? '').includes(needle)))
      .sort((a, b) => (a.code ?? a.catalogue_code ?? '').localeCompare(b.code ?? b.catalogue_code ?? '', undefined, { numeric: true, sensitivity: 'base' }));
  };

  /** 021 US6: a new kind keeps only the material, pin and covered teeth it takes; free text stays for `other` (and a
   * legacy text is kept as recorded). */
  const withKind = (d: typeof draft, kind: dentalApi.DentalProcedureKind): typeof draft => ({
    ...d,
    kind,
    material_code: d.material_code && (materialsFor(kind) as readonly string[]).includes(d.material_code) ? d.material_code : '',
    parapulpal_pin: takesPin(kind) ? d.parapulpal_pin : false,
    material: kind === 'other' ? d.material : legacyMaterial,
    // Several teeth chosen for spanning work become the teeth it covers (one procedure).
    covered_teeth: isSpanning(kind) ? (d.more_teeth.length > 0 ? [...d.more_teeth] : d.covered_teeth) : [],
    more_teeth: isSpanning(kind) ? [] : d.more_teeth,
  });

  const pickPlannedItem = (id: string) => {
    setPlannedProcedureId(id);
    if (!id) return;
    const item = linkablePlans.flatMap((p) => p.open_items).find((i) => i.id === id);
    if (!item) return;
    setDraft((d) =>
      withKind(
        {
          ...d,
          service_id: item.service_id ?? '',
          name: item.name,
          unit_price: item.estimated_price,
          discount: item.discount,
          quantity: 1,
          tooth_number: item.tooth_number != null ? String(item.tooth_number) : '',
          tooth_surface: item.tooth_surfaces,
          more_teeth: [],
        },
        item.dental_kind ?? 'other',
      ),
    );
  };

  const canResolveConditions = open && can('dental_chart', 'write') && draft.tooth_number !== '';
  // 021 US6 (FR-039): the tooth's state decides which kinds are offered — read whenever the chart may be read.
  const canReadChart = open && (can('dental_chart', 'read') || can('dental_chart', 'write')) && draft.tooth_number !== '';

  useEffect(() => {
    if (!canReadChart) {
      setTeeth([]);
      return;
    }
    dentalApi
      .getChart(patientId)
      .then((chart) => (chart ? dentalApi.listTeeth(chart.id) : []))
      .then(setTeeth)
      .catch(() => setTeeth([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canReadChart, patientId]);

  const toothNumber = Number(draft.tooth_number);
  const validTooth = draft.tooth_number !== '' && isValidToothNumber(toothNumber);
  // Owner 2026-10-23: every tooth this entry is for — several only on a new procedure, saved one procedure each.
  const chosenTeeth = validTooth ? [toothNumber, ...draft.more_teeth] : [];
  const several = chosenTeeth.length > 1;
  const chartTooth = (n: number) => teeth.find((tooth) => tooth.tooth_number === n);
  const selectedTooth = validTooth ? chartTooth(toothNumber) : undefined;
  const resolvableConditions = chosenTeeth.flatMap((n) => (chartTooth(n)?.conditions ?? []).filter((c) => c.status !== 'treated').map((c) => ({ ...c, on_tooth: n })));
  const stateOf = (n: number) => {
    const tooth = chartTooth(n);
    return tooth ? { status: tooth.status, open_conditions: tooth.conditions.filter((c) => c.status !== 'treated').map((c) => c.condition) } : null;
  };
  // MVP v1.16 §10 rule 15: only the kinds every chosen tooth takes now (the current kind stays, so an older entry edits as before).
  const kindOptions = DENTAL_PROCEDURE_KINDS.filter(
    (kind) => kind === draft.kind || chosenTeeth.every((n) => { const state = stateOf(n); return !state || kindOfferedOn(kind, state); }),
  );
  const materials = materialsFor(draft.kind);

  const toggleResolveCondition = (id: string) =>
    setDraft((d) => ({ ...d, resolves_condition_ids: d.resolves_condition_ids.includes(id) ? d.resolves_condition_ids.filter((x) => x !== id) : [...d.resolves_condition_ids, id] }));

  // 051 (MVP v1.49 §9 rule 27): a service on teeth is one procedure per tooth, each of quantity 1 — the box reads "N (one per
  // tooth)". Work spanning teeth and services without a tooth keep a free quantity; a row recorded before v1.49 with a tooth
  // and a quantity above 1 keeps its box (the server refuses only raising it).
  const spanningKind = isSpanning(draft.kind);
  const olderMultiple = !!procedure && procedure.tooth_number != null && procedure.quantity > 1;
  const quantityPerTooth = validTooth && !spanningKind && !olderMultiple;
  const quantity = quantityPerTooth ? 1 : Number(draft.quantity) || 1;

  const total = useMemo(() => {
    const subtotal = (Number(draft.unit_price) || 0) * quantity;
    const discount = Number(draft.discount) || 0;
    return units.fixed(Math.max(subtotal - discount, 0));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.unit_price, quantity, draft.discount, units.digits]);
  const grandTotal = units.fixed(Number(total) * Math.max(chosenTeeth.length, 1));

  // 051 (§9 rule 26): pre-pick the diagnosis of the first tooth (else the visit's only one) — zero clicks on the usual path.
  const firstTooth = validTooth ? toothNumber : null;
  useEffect(() => {
    if (!open || procedure || diagnosisTouched) return;
    setDiagnosisId(autoPickDiagnosis(visitDiagnoses, earlierDiagnoses, firstTooth));
  }, [open, procedure, diagnosisTouched, visitDiagnoses, earlierDiagnoses, firstTooth]);

  const pickService = (id: string) => {
    const service = services.find((s) => s.id === id);
    setDraft((d) =>
      withKind({ ...d, service_id: id, name: service ? service.name : d.name, unit_price: service ? service.default_price : d.unit_price }, service ? (service.dental_kind ?? 'other') : d.kind),
    );
  };

  // 021 US6 (rule 15): spanning work covers the procedure's tooth and the teeth picked for it, in one arch.
  const spanning = isSpanning(draft.kind);
  // A new entry may take several teeth; spanning work lists the teeth it covers instead.
  const multiTooth = !procedure && !spanning;
  const coveredTeeth = spanning && validTooth ? normaliseCoveredTeeth([toothNumber, ...draft.covered_teeth]) : [];
  const labelOf = (n: number) => (TEETH.get(n) ? toothLabel(TEETH.get(n)!, labelMode) : String(n));
  // A span refusal can carry several reasons at once (a covered tooth that refuses the kind, a bar with no implant under
  // it); the server sends them all, each with its tooth, so every one is shown instead of the first alone.
  const coveredRefusals = form.fieldErrorList.filter((entry) => entry.field === 'dental.covered_teeth');

  /** The picked covered teeth; when they leave out the procedure's tooth, the procedure moves to the lowest of them. */
  const pickCovered = (picked: number[]) => {
    const list = normaliseCoveredTeeth(picked);
    if (list.length > 0 && validTooth && !list.includes(toothNumber)) changeTooth(String(list[0]));
    setDraft((d) => ({ ...d, covered_teeth: list }));
    // The refusal was about the teeth that were covered; they have just changed, so its message goes with them.
    form.clearField('dental.covered_teeth');
    form.clearField('dental.covered_teeth_invalid');
    form.clearField('dental.span_needs_implant');
    setPicking(false);
  };

  // Surfaces belong to a tooth: keep only those that exist on the new tooth (the API refuses others).
  const changeTooth = (value: string) => {
    const next = Number(value);
    // The refusal was about the tooth that was typed; the tooth has just changed, so its message goes with it - waiting for the next
    // Save tells the person their correction did not work.
    form.clearField('tooth_number');
    setDraft((d) => {
      const allowed = value !== '' && isValidToothNumber(next) ? new Set<string>(surfacesFor(next)) : new Set<string>();
      return { ...d, tooth_number: value, tooth_surface: d.tooth_surface.filter((s) => allowed.has(s)) };
    });
  };

  /** Owner 2026-10-23: the first tooth drives the form (surfaces, kinds, conditions); the rest are saved alongside. */
  const changeTeeth = (list: number[]) => {
    form.clearField('tooth_number');
    changeTooth(list.length > 0 ? String(list[0]) : '');
    setDraft((d) => ({ ...d, more_teeth: list.slice(1) }));
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void save(false);
  };

  const save = async (again: boolean) => {
    form.reset();
    // What the dialog can refuse itself is said under the field that caused it, named as the label on screen names it — never in the banner.
    const missing: Record<string, string> = {};
    if (toothInvalid) {
      missing.tooth_number = t('dental.tooth_input.invalid', { notation: t(`dental.label_mode.${labelMode}`) });
    }
    if (!draft.name.trim()) missing.name = t('common.field_required', { field: t('encounter.procedure.name') });
    if (draft.unit_price.trim() === '') missing.unit_price = t('common.field_required', { field: t('encounter.procedure.unit_price') });
    // 051 (§9 rule 26): with the clinic's setting on, a new service (or one that had a link) needs its diagnosis — said here,
    // before any request (the API refuses it too).
    if (diagnosisRequired && !diagnosisId && (!procedure || !!procedure.diagnosis_id)) {
      missing.diagnosis_id = t('encounter.procedure.diagnosis_required');
    }
    if (Object.keys(missing).length > 0) {
      form.showFieldErrors(missing);
      return;
    }
    setSaving(true);
    setSavedSome([]);
    // Always sent with a tooth: the server keeps stored dental fields when `dental` is absent (research R27).
    const hasDental = draft.tooth_number !== '';
    const inputFor = (tooth: number | null, first: boolean): encountersApi.ProcedureInput => {
      // Owner 2026-10-23: with several teeth each procedure takes the surfaces as that tooth has them, and only its own conditions.
      const resolves = several ? resolvableConditions.filter((c) => c.on_tooth === tooth && draft.resolves_condition_ids.includes(c.id)).map((c) => c.id) : draft.resolves_condition_ids;
      return {
        service_id: draft.service_id || undefined,
        name: draft.name || undefined,
        description: draft.description || undefined,
        tooth_number: tooth,
        tooth_surface: validTooth && tooth != null ? (several ? surfacesOnTooth(tooth, draft.tooth_surface) : draft.tooth_surface) : [],
        // 051 (§9 rule 27): one per tooth — every per-tooth save is quantity 1.
        quantity,
        // 051 (§9 rule 26): every tooth's service names the same diagnosis; an edit sends the link only when it changed.
        ...(procedure
          ? diagnosisId !== (procedure.diagnosis_id ?? '')
            ? { diagnosis_id: diagnosisId || null }
            : {}
          : diagnosisId
            ? { diagnosis_id: diagnosisId }
            : {}),
        // 045 (§12 rule 36): "12.500" is 12.5 — trailing zeros are not digits the currency lacks.
        unit_price: plainAmount(draft.unit_price),
        discount: plainAmount(draft.discount),
        notes: draft.notes || undefined,
        // A planned item is one tooth's work: it links to the first procedure only.
        ...(first && canLinkPlan && plannedProcedureId !== initialPlannedProcedureId
          ? { planned_procedure_id: plannedProcedureId || null }
          : {}),
        // 058: the work of an additional cost is one unit; it names the request on the first procedure only (the server allows one).
        ...(first && !procedure && costRequestId ? { additional_cost_request_id: costRequestId } : {}),
        ...(hasDental
          ? {
              dental: {
                kind: draft.kind,
                // Free text: kind `other`, or the text an older entry was recorded with (kept as it is).
                material: draft.material || undefined,
                ...(materials.length > 0 ? { material_code: draft.material_code || null } : {}),
                ...(takesPin(draft.kind) ? { parapulpal_pin: draft.parapulpal_pin } : {}),
                ...(spanning ? { covered_teeth: coveredTeeth } : {}),
                shade: draft.shade || undefined,
                resolves_condition_ids: resolves.length ? resolves : undefined,
              },
            }
          : {}),
      };
    };
    const targets: (number | null)[] = several ? chosenTeeth : [draft.tooth_number ? Number(draft.tooth_number) : null];
    const warnings: string[] = [];
    let done = 0;
    let last: encountersApi.Procedure | null = null;
    try {
      for (const tooth of targets) {
        const input = inputFor(tooth, done === 0);
        const saved = procedure
          ? await encountersApi.updateProcedure(procedure.id, { ...input, ...(procedure.updated_at ? { expected_updated_at: procedure.updated_at } : {}) })
          : await encountersApi.addProcedure(encounterId, input, `${submissionKey.current}:${tooth ?? 'none'}`);
        for (const key of saved.warnings ?? []) if (!warnings.includes(key)) warnings.push(key);
        done += 1;
        last = saved;
        // The page shows each saved tooth at once; the dialog stays open until the last one.
        if (done < targets.length) onSaved(saved, { partial: true });
      }
    } catch (err) {
      if (done > 0) {
        // A retry saves only the teeth still in the field; the plan link went with the first one.
        setSavedSome(chosenTeeth.slice(0, done));
        changeTeeth(chosenTeeth.slice(done));
        setPlannedProcedureId(initialPlannedProcedureId);
      }
      // No answer at all (the request may have landed): say the save is unconfirmed, and let the retry carry the same key so it replays
      // the line rather than billing the work a second time.
      // A lost answer comes back as `ApiError(0, 'errors.network')` - an ApiError, so status 0 is the test, not `!isApiError`.
      setUnconfirmed(!procedure && (!isApiError(err) || err.status === 0));
      form.setFromError(err);
      setSaving(false);
      return;
    }
    setSaving(false);
    setUnconfirmed(false);
    if (!last) return;
    // A finished submission never reuses its key: the next one is a new request, not a retry of this one.
    if (done === targets.length) submissionKey.current = crypto.randomUUID();
    if (warnings.length > 0) {
      setSavedWithWarnings({ saved: { ...last, warnings }, again });
      return;
    }
    onSaved(last, { again });
    if (again) setResetKey((k) => k + 1);
  };

  /** Hands a save that came back with warnings to the caller once they have been read. */
  const finishWarnedSave = () => {
    if (!savedWithWarnings) return;
    const { saved, again } = savedWithWarnings;
    setSavedWithWarnings(null);
    onSaved(saved, { again });
    if (again) setResetKey((k) => k + 1);
  };

  const cancelProcedure = async () => {
    if (!procedure) return;
    setSaving(true);
    form.reset();
    try {
      // Status only: the server keeps the stored dental fields and reverts linked plan/chart work (§10 rule 5, §11 rule 15).
      const saved = await encountersApi.updateProcedure(procedure.id, { status: 'cancelled', ...(procedure.updated_at ? { expected_updated_at: procedure.updated_at } : {}) });
      if (saved.warnings && saved.warnings.length > 0) {
        setConfirmingCancel(false);
        setSavedWithWarnings({ saved, again: false });
        return;
      }
      onSaved(saved);
    } catch (err) {
      form.setFromError(err);
      setConfirmingCancel(false);
    } finally {
      setSaving(false);
    }
  };

  const canCancel = !!procedure && procedure.status !== 'cancelled';
  const warnedKeys = savedWithWarnings?.saved.warnings ?? [];

  return (
    <Modal
      open={open}
      onClose={savedWithWarnings ? finishWarnedSave : onClose}
      title={procedure ? t('common.edit') : t('encounter.add_procedure')}
      size="lg"
      footer={
        picking ? undefined : (
          <div className="w-full min-w-0 space-y-ds-2">
            {unconfirmed && <Alert variant="warning">{t('encounter.procedure.unconfirmed')}</Alert>}
            {/* A summary only when there is no field saying it better: the server's own sentence is kept, the generic one is not. */}
            {form.banner && Object.keys(form.fieldErrors).length === 0 && <Alert variant="error">{form.banner}</Alert>}
            <div className="flex flex-wrap justify-end gap-ds-2">
              {savedWithWarnings ? (
                <>
                  <Button onClick={finishWarnedSave}>{t('common.close')}</Button>
                </>
              ) : confirmingCancel ? (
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
              )}
            </div>
          </div>
        )
      }
    >
      {picking === 'tooth' && (
        <ToothPickerPanel
          mode={multiTooth ? 'multiple' : 'single'}
          value={chosenTeeth}
          teeth={teeth.length > 0 ? teeth : undefined}
          patientId={patientId}
          patientDateOfBirth={patientDateOfBirth}
          onConfirm={(picked) => {
            setToothInvalid(false);
            if (multiTooth) changeTeeth(picked);
            else changeTooth(String(picked[0]));
            setPicking(false);
          }}
          onCancel={() => setPicking(false)}
        />
      )}
      {picking === 'covered' && (
        <ToothPickerPanel
          mode="multiple"
          value={coveredTeeth}
          teeth={teeth.length > 0 ? teeth : undefined}
          patientId={patientId}
          patientDateOfBirth={patientDateOfBirth}
          onConfirm={pickCovered}
          onCancel={() => setPicking(false)}
        />
      )}
      <form hidden={picking !== false} id="procedure-form" onSubmit={submit} className="space-y-ds-5" noValidate>
        {savedWithWarnings && (
          <div data-testid="procedure-warnings">
            <Alert variant="warning">{warnedKeys.map((key) => t(key.startsWith('billing.') ? warningKey(key) : key)).join(' ')}</Alert>
          </div>
        )}
        {savedSome.length > 0 && <Alert variant="info">{t('encounter.procedure.saved_some', { teeth: savedSome.map(labelOf).join(', ') })}</Alert>}
        {confirmingCancel && <Alert variant="warning">{t('encounter.procedure.cancel_confirm')}</Alert>}
        {canLinkPlan && (
          <Select
            name="planned_procedure_id"
            label={t('encounter.procedure.from_plan')}
            value={plannedProcedureId}
            error={form.fieldErrors.planned_procedure_id}
            onChange={(e) => { pickPlannedItem(e.target.value); form.clearField('planned_procedure_id'); }}
            options={plannedItemOptions}
          />
        )}
        {/* 038 (MVP v1.34 §27.3 DM8): a dermatology service records its settings and the lesions it treated. */}
        {hasModule('derm.chart') && can('derm_chart', 'read') && services.find((s) => s.id === draft.service_id)?.specialty === 'dermatology' && (
          <DermSettingsSection
            procedureId={procedure?.id ?? null}
            patientId={patientId}
            serviceName={services.find((s) => s.id === draft.service_id)?.name}
            canWrite={can('derm_chart', 'write')}
          />
        )}
        {/* 051 (MVP v1.49 §9 rule 26): the diagnosis the service treats — pre-picked, required when the clinic says so. */}
        <section className="space-y-ds-2 rounded-md border border-border bg-surface-subtle p-ds-4" data-testid="diagnosis-picker">
        <DiagnosisPicker
          encounterId={encounterId}
          visitDiagnoses={visitDiagnoses}
          earlierDiagnoses={earlierDiagnoses}
          current={procedure?.diagnosis ?? null}
          value={diagnosisId}
          onChange={(id) => {
            setDiagnosisId(id);
            setDiagnosisTouched(true);
            form.clearField('diagnosis_id');
          }}
          required={diagnosisRequired}
          error={form.fieldErrors.diagnosis_id}
          canAdd={can('encounters', 'update')}
          onAdded={(diagnosis) => onDiagnosisAdded?.(diagnosis)}
          onOpenDiagnosis={onOpenDiagnosis}
        />
        </section>
        {pendingCosts.length > 0 && (
          <Select
            name="additional_cost_request_id"
            label={t('additionalCosts.link_label')}
            value={costRequestId}
            error={form.fieldErrors.additional_cost_request_id}
            onChange={(e) => {
              setCostRequestId(e.target.value);
              form.clearField('additional_cost_request_id');
            }}
            options={[{ value: '', label: t('additionalCosts.link_none') }, ...pendingCosts.map((c) => ({ value: c.id, label: `${c.description || t(`additionalCosts.kind.${c.kind}`)} - ${formatMoney(c.proposed_amount, c.currency, i18n.language)}` }))]}
          />
        )}
        <section className="space-y-ds-3 rounded-md border border-border bg-surface-subtle p-ds-4">
        <Combobox<servicesApi.Service>
          name="service_id"
          label={t('encounter.procedure.service')}
          placeholder={t('encounter.procedure.search_service')}
          minChars={0}
          loadOptions={async (query) => serviceMatches(query)}
          getKey={(service) => service.id}
          onSelect={(service) => pickService(service.id)}
          emptyLabel={t('combobox.no_results')}
          renderOption={(service, active) => {
            const code = service.code ?? service.catalogue_code;
            const name = i18n.language.startsWith('ar') ? service.name_ar || service.name : service.name;
            return <span className={`flex flex-wrap items-baseline gap-x-ds-2${active ? ' font-semibold' : ''}`}>
              {code && <Badge variant="secondary"><span dir="ltr">{code}</span></Badge>}
              <span>{name}</span><span className="text-sm text-text-secondary">{service.default_price}</span>
            </span>;
          }}
        />
        <div className="grid grid-cols-1 gap-ds-4 sm:grid-cols-2 lg:grid-cols-3">
          <div className="sm:col-span-2 lg:col-span-3">
            <Input name="name" required label={t('encounter.procedure.name')} value={draft.name} error={form.fieldErrors.name} onChange={(e) => { setDraft({ ...draft, name: e.target.value }); form.clearField('name'); }} />
          </div>
          <Input type="number" name="unit_price" required dir="ltr" min={0} step={units.step} label={t('encounter.procedure.unit_price')} value={draft.unit_price} error={form.fieldErrors.unit_price} onChange={(e) => { setDraft({ ...draft, unit_price: e.target.value }); form.clearField('unit_price'); }} />
          {quantityPerTooth ? (
            <Input
              name="quantity"
              readOnly
              label={t('encounter.procedure.quantity')}
              hint={t('encounter.procedure.quantity_per_tooth_hint')}
              value={t('encounter.procedure.quantity_per_tooth', { count: chosenTeeth.length })}
              error={form.fieldErrors.quantity}
            />
          ) : (
            <Input type="number" name="quantity" dir="ltr" min={1} label={t('encounter.procedure.quantity')} value={draft.quantity} error={form.fieldErrors.quantity} onChange={(e) => { setDraft({ ...draft, quantity: Number(e.target.value) || 1 }); form.clearField('quantity'); }} />
          )}
          <Input type="number" name="discount" dir="ltr" min={0} step={units.step} label={t('encounter.procedure.discount')} value={draft.discount} error={form.fieldErrors.discount} onChange={(e) => { setDraft({ ...draft, discount: e.target.value }); form.clearField('discount'); }} />
        </div>
        <p className="m-0 border-t border-border pt-ds-3 text-end text-md font-semibold text-text" data-testid="procedure-total">
          {t('encounter.procedure.total')}: <span dir="ltr">{several ? t('encounter.procedure.total_teeth', { total: grandTotal, count: chosenTeeth.length, each: total }) : total}</span>
        </p>
        </section>

        <section className="space-y-ds-3 rounded-md border border-border p-ds-4">
          <div className="flex flex-wrap items-end gap-ds-2">
            <div className="min-w-0 flex-1">
              {multiTooth ? (
                <ToothNumbersInput
                  label={t('encounter.procedure.tooth_numbers')}
                  value={chosenTeeth}
                  error={form.fieldErrors.tooth_number}
                  onChange={(list, invalid) => {
                    setToothInvalid(invalid);
                    changeTeeth(list);
                  }}
                />
              ) : (
                <ToothNumberInput
                  label={t('encounter.procedure.tooth_number')}
                  value={draft.tooth_number === '' ? null : Number(draft.tooth_number)}
                  error={form.fieldErrors.tooth_number}
                  onChange={(n, invalid) => {
                    setToothInvalid(invalid);
                    changeTooth(n == null ? '' : String(n));
                  }}
                />
              )}
            </div>
            <PickOnChartButton onClick={() => setPicking('tooth')} />
          </div>
        {validTooth && (
          <div>
            <SurfacePicker
              toothNumber={toothNumber}
              value={draft.tooth_surface}
              onChange={(tooth_surface) => { setDraft((d) => ({ ...d, tooth_surface })); form.clearField('tooth_surface'); }}
              conditions={several ? undefined : selectedTooth?.conditions}
              label={t('encounter.procedure.tooth_surface')}
              error={form.fieldErrors.tooth_surface}
            />
            {several && <p className="mt-ds-1 text-sm text-text-secondary">{t('encounter.procedure.surfaces_each')}</p>}
          </div>
        )}
        {validTooth && (
          <div>
            <Select
              name="kind"
              label={t('dental.procedure_fields.kind')}
              value={draft.kind}
              error={form.fieldErrors['dental.kind']}
              onChange={(e) => { setDraft((d) => withKind(d, e.target.value as dentalApi.DentalProcedureKind)); form.clearField('dental.kind'); }}
              options={kindOptions.map((kind) => ({ value: kind, label: t(`dental.procedure_kind.${kind}`) }))}
            />
            {(draft.kind === 'extraction' || draft.kind === 'implant') && (
              <p className="mt-ds-1 text-sm text-text-secondary" data-testid="procedure-kind-hint">
                {t(`dental.procedure_fields.kind_hint_${draft.kind}`)}
              </p>
            )}
          </div>
        )}
        {/* 021 US6: a denture or bar records every tooth it covers, chosen on the chart. */}
        {validTooth && spanning && (
          <div data-testid="covered-teeth">
            <p className="mb-ds-1 text-sm font-medium text-text">
              {t('dental.kind.covered_teeth')}
              <span className="text-danger ms-1" aria-hidden="true">*</span>
            </p>
            <div className="flex flex-wrap items-center gap-ds-2">
              {coveredTeeth.map((n) => (
                <Badge key={n} variant="info">
                  {labelOf(n)}
                </Badge>
              ))}
              <Button size="sm" variant="secondary" onClick={() => setPicking('covered')}>
                {t('dental.kind.covered_pick')}
              </Button>
            </div>
            <p className="mt-ds-1 text-sm text-text-secondary">{t('dental.kind.covered_hint')}</p>
            {coveredRefusals.length > 0 ? (
                          <ul className="mt-ds-1 space-y-ds-1 text-sm text-danger" data-testid="covered-teeth-refusals">
                            {coveredRefusals.map((refusal, index) => (
                              <li key={`${refusal.tooth_number ?? 'tooth'}-${index}`}>
                                {refusal.tooth_number != null ? `${labelOf(refusal.tooth_number)}: ` : ''}
                                {refusal.message}
                              </li>
                            ))}
                          </ul>
                        ) : (
                          /* The refusal belongs to this field even when its key names no control: the teeth the kind cannot cover, and the implant a span needs. */
                          (form.fieldErrors['dental.covered_teeth'] ||
                            form.fieldErrors['dental.covered_teeth_invalid'] ||
                            form.fieldErrors['dental.span_needs_implant']) && (
                            <p role="alert" className="mt-ds-1 text-sm font-medium text-danger">
                              {form.fieldErrors['dental.covered_teeth'] ||
                                form.fieldErrors['dental.covered_teeth_invalid'] ||
                                form.fieldErrors['dental.span_needs_implant']}
                            </p>
                          )
                        )}
          </div>
        )}
        {draft.tooth_number !== '' && (
          <div className="grid grid-cols-1 gap-ds-4 md:grid-cols-2">
            {/* MVP v1.16 *Dental Materials*: the list the kind takes; free text for `other` only. */}
            {materials.length > 0 && (
              <Select
                name="material_code"
                label={t('dental.procedure_fields.material')}
                value={draft.material_code}
                error={form.fieldErrors['dental.material_code']}
                onChange={(e) => { setDraft({ ...draft, material_code: e.target.value as DentalMaterial | '' }); form.clearField('dental.material_code'); }}
                options={[{ value: '', label: t('dental.material.none') }, ...materials.map((m) => ({ value: m, label: t(`dental.material.${m}`) }))]}
              />
            )}
            {draft.kind === 'other' && (
              <Input name="material" label={t('dental.procedure_fields.material')} value={draft.material} onChange={(e) => setDraft({ ...draft, material: e.target.value })} />
            )}
            {draft.kind !== 'other' && legacyMaterial && (
              <p className="text-sm text-text-secondary" data-testid="legacy-material">
                {t('dental.material.legacy', { text: legacyMaterial })}
              </p>
            )}
            <Input name="shade" dir="ltr" label={t('dental.procedure_fields.shade')} value={draft.shade} onChange={(e) => setDraft({ ...draft, shade: e.target.value })} />
            {takesPin(draft.kind) && (
              <div className="md:col-span-2">
                <Checkbox
                  name="parapulpal_pin"
                  label={t('dental.kind.parapulpal_pin')}
                  checked={draft.parapulpal_pin}
                  onChange={(e) => { setDraft({ ...draft, parapulpal_pin: e.target.checked }); form.clearField('dental.parapulpal_pin'); }}
                />
                {form.fieldErrors['dental.parapulpal_pin'] && <p className="mt-ds-1 text-sm text-danger">{form.fieldErrors['dental.parapulpal_pin']}</p>}
              </div>
            )}
          </div>
        )}
        {canResolveConditions && resolvableConditions.length > 0 && (
          <div>
            <p className="mb-ds-1 text-sm font-medium text-text">{t('dental.procedure_fields.resolves_conditions')}</p>
            <div className="flex flex-col gap-ds-2">
              {resolvableConditions.map((c) => (
                <Checkbox
                  key={c.id}
                  label={`${several ? `${labelOf(c.on_tooth)} · ` : ''}${conditionName(c, t)} (${t(`dental.condition_status.${c.status}`)})`}
                  checked={draft.resolves_condition_ids.includes(c.id)}
                  onChange={() => toggleResolveCondition(c.id)}
                />
              ))}
            </div>
          </div>
        )}
        </section>
        <section className="grid grid-cols-1 gap-ds-4 rounded-md border border-border p-ds-4 lg:grid-cols-2" aria-label={t('encounter.procedure.description')}>
          <SuggestedTextarea suggestions="procedure_notes" name="description" label={t('encounter.procedure.description')} value={draft.description} onValueChange={(description) => setDraft({ ...draft, description })} rows={2} />
          <SuggestedTextarea suggestions="procedure_notes" name="notes" label={t('encounter.procedure.notes')} value={draft.notes} onValueChange={(notes) => setDraft({ ...draft, notes })} rows={2} />
        </section>
      </form>
    </Modal>
  );
}

export default ProcedureDialog;
