import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as dentalApi from '../../api/dental';
import * as treatmentPlansApi from '../../api/treatment-plans';
import * as servicesApi from '../../api/services';
import { isApiError } from '../../api/client';
import { Alert, Button, Input, Modal, Popover, Select } from '../ui';
import { DECIDUOUS_TEETH, PERMANENT_TEETH, TEETH, readingOrderOf, toothLabelOf, type LabelMode } from './teeth';
import { workOf } from './work';

/** What a preset changed, so the chart reloads the right thing. */
export type PresetChange = 'chart' | 'teeth' | 'plan';

export interface PresetsMenuProps {
  chart: dentalApi.DentalChart;
  teeth: dentalApi.Tooth[];
  patientId: string;
  /** The visit the chart is open in — a plan a span preset creates is linked to it. */
  encounterId?: string;
  labelMode: LabelMode;
  /** Dental Chart Write: the dentition and edentulous presets. */
  canWriteChart: boolean;
  /** Treatment Plans Write (where the chart may plan): the prosthetic-span presets. */
  canPlan: boolean;
  onChanged: (change: PresetChange) => void;
}

type DentitionPreset = 'primary' | 'mixed' | 'edentulous_upper' | 'edentulous_lower';

/** A prosthetic span from one FDI tooth to another across the midline (both ends included). */
interface SpanPreset {
  key: string;
  from: number;
  to: number;
  /** Named as a bridge between its ends, or as a full-arch restoration of its jaw. */
  name: 'bridge' | 'full_arch_upper' | 'full_arch_lower';
}

/** MVP v1.16 §10 rule 20: front bridges and full-arch restorations of both jaws (contracts/ui.md §7). */
const SPANS: readonly SpanPreset[] = [
  { key: 'bridge_13_23', from: 13, to: 23, name: 'bridge' },
  { key: 'bridge_12_22', from: 12, to: 22, name: 'bridge' },
  { key: 'bridge_16_26', from: 16, to: 26, name: 'bridge' },
  { key: 'bridge_43_33', from: 43, to: 33, name: 'bridge' },
  { key: 'bridge_42_32', from: 42, to: 32, name: 'bridge' },
  { key: 'bridge_46_36', from: 46, to: 36, name: 'bridge' },
  { key: 'full_arch_upper', from: 17, to: 27, name: 'full_arch_upper' },
  { key: 'full_arch_lower', from: 47, to: 37, name: 'full_arch_lower' },
];

const NEW_PLAN = '__new__';
const LRI = String.fromCharCode(0x2066);
const PDI = String.fromCharCode(0x2069);

const BY_FDI = new Map(PERMANENT_TEETH.map((tooth) => [tooth.fdi, tooth.number]));

/** The stored numbers of a span: positions 1…p of both quadrants it crosses. */
const spanTeeth = (span: SpanPreset): number[] => {
  const [qa, pa] = [Math.floor(span.from / 10), span.from % 10];
  const [qb, pb] = [Math.floor(span.to / 10), span.to % 10];
  const fdis = [...Array.from({ length: pa }, (_, i) => qa * 10 + i + 1), ...Array.from({ length: pb }, (_, i) => qb * 10 + i + 1)];
  return fdis.map((fdi) => BY_FDI.get(fdi)!).filter((n) => n !== undefined);
};

const upperOf = (n: number) => TEETH.get(n)?.arch === 'upper';

const inReadingOrder = (numbers: readonly number[]) =>
  readingOrderOf(numbers.flatMap((n) => (TEETH.has(n) ? [TEETH.get(n)!] : []))).map((tooth) => tooth.number);

type Pending =
  | { kind: 'dentition'; preset: DentitionPreset }
  | { kind: 'span'; span: SpanPreset };

/**
 * 021 US8 (FR-053, MVP v1.16 §10 rule 20, research R17): one-click presets that run the chart's existing actions after a
 * confirmation listing the teeth they change — primary / mixed dentition through the chart type (§10 rule 3 adds the
 * records, nothing is deleted), an edentulous jaw through the bulk status (rule 9; teeth with records are listed for
 * review first), and prosthetic spans as planned items of a draft plan through §11's bulk planning.
 */
export function PresetsMenu({ chart, teeth, patientId, encounterId, labelMode, canWriteChart, canPlan, onChanged }: PresetsMenuProps) {
  const { t, i18n } = useTranslation();
  const anchor = useRef<HTMLButtonElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const rtl = i18n.dir() === 'rtl';
  const label = (n: number) => toothLabelOf(n, labelMode);
  const onChart = useMemo(() => new Map(teeth.map((tooth) => [tooth.tooth_number, tooth])), [teeth]);

  // ---- what each preset changes ------------------------------------------------------------------------------------
  const absentOf = (set: readonly { number: number }[]) => inReadingOrder(set.map((tooth) => tooth.number).filter((n) => !onChart.has(n)));
  const missingPermanent = absentOf(PERMANENT_TEETH);
  const missingPrimary = absentOf(DECIDUOUS_TEETH);
  const edentulous = (upper: boolean) =>
    readingOrderOf(teeth.filter((tooth) => upperOf(tooth.tooth_number) === upper && tooth.status !== 'implant' && tooth.status !== 'missing'));

  /** The teeth a preset changes: the records a dentition adds, or the teeth an edentulous jaw sets missing. None = nothing to do. */
  const dentitionTeeth = (preset: DentitionPreset): number[] => {
    if (preset === 'primary') return missingPrimary;
    if (preset === 'mixed') return inReadingOrder([...missingPermanent, ...missingPrimary]);
    return edentulous(preset === 'edentulous_upper').map((tooth) => tooth.tooth_number);
  };

  const spanName = (span: SpanPreset) => {
    if (span.name !== 'bridge') return t(`dental.presets.${span.name}`);
    const [from, to] = [label(BY_FDI.get(span.from)!), label(BY_FDI.get(span.to)!)];
    return t('dental.presets.bridge', { span: rtl ? `${LRI}${from}–${to}${PDI}` : `${from}–${to}` });
  };
  const presetName = (p: Pending) => (p.kind === 'span' ? spanName(p.span) : t(`dental.presets.${p.preset}`));

  // ---- span planning: draft plans and services, loaded when a span preset is opened --------------------------------
  const [plans, setPlans] = useState<treatmentPlansApi.PlanSummary[]>([]);
  const [planId, setPlanId] = useState(NEW_PLAN);
  const [planTitle, setPlanTitle] = useState('');
  const [services, setServices] = useState<servicesApi.Service[]>([]);
  const [abutmentService, setAbutmentService] = useState('');
  const [ponticService, setPonticService] = useState('');
  // A plan / phase created by an attempt that failed later is reused by the retry.
  const created = useRef<{ planId?: string; phaseId?: string }>({});

  const spanOpen = pending?.kind === 'span';
  useEffect(() => {
    if (!spanOpen) return;
    created.current = {};
    setPlanTitle(t('dental.presets.plan_title_default'));
    treatmentPlansApi
      .listForPatient(patientId)
      .then((result) => {
        const drafts = result.items.filter((plan): plan is treatmentPlansApi.PlanSummary => plan.status === 'draft');
        setPlans(drafts);
        setPlanId(drafts[0]?.id ?? NEW_PLAN);
      })
      .catch(() => setPlans([]));
    servicesApi
      .list()
      .then((result) => {
        setServices(result.items);
        const abutment = result.items.find((s) => s.dental_kind === 'bridge_abutment') ?? result.items.find((s) => s.dental_kind === 'crown');
        const pontic = result.items.find((s) => s.dental_kind === 'bridge_pontic') ?? abutment;
        setAbutmentService(abutment?.id ?? '');
        setPonticService(pontic?.id ?? '');
      })
      .catch(() => setServices([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spanOpen, patientId]);

  const spanParts = (span: SpanPreset) => {
    const numbers = inReadingOrder(spanTeeth(span));
    const missing = (n: number) => onChart.get(n)?.status === 'missing';
    return { abutments: numbers.filter((n) => !missing(n)), pontics: numbers.filter(missing) };
  };

  // ---- review list for the edentulous presets: teeth with work or open findings ------------------------------------
  const reviewOf = (numbers: readonly number[]) =>
    numbers.flatMap((n) => {
      const tooth = onChart.get(n);
      if (!tooth) return [];
      const names = [
        ...new Set(tooth.conditions.filter((c) => c.status !== 'treated').map((c) => t(`dental.condition_type.${c.condition}`))),
        ...workOf(tooth).kinds.map((kind) => t(`dental.procedure_kind.${kind}`)),
      ];
      return names.length ? [`${label(n)} — ${names.join(t('dental.plannedChanges.list_separator'))}`] : [];
    });

  // ---- apply -------------------------------------------------------------------------------------------------------
  const close = () => {
    setPending(null);
    setError(null);
  };

  const applyDentition = async (preset: DentitionPreset) => {
    if (preset === 'primary') {
      await dentalApi.updateChart(chart.id, { chart_type: 'child', expected_updated_at: chart.last_updated_at, ...(encounterId ? { encounter_id: encounterId } : {}) });
      return 'chart' as const;
    }
    if (preset === 'mixed') {
      // §10 rule 3: a chart type adds the records of its dentition; the chart ends as a child's chart holding both sets.
      if (missingPermanent.length > 0) await dentalApi.updateChart(chart.id, { chart_type: 'adult', expected_updated_at: chart.last_updated_at, ...(encounterId ? { encounter_id: encounterId } : {}) });
      await dentalApi.updateChart(chart.id, { chart_type: 'child', expected_updated_at: chart.last_updated_at, ...(encounterId ? { encounter_id: encounterId } : {}) });
      return 'chart' as const;
    }
    await dentalApi.setStatusBulk(chart.id, edentulous(preset === 'edentulous_upper').map((tooth) => tooth.id), 'missing', encounterId);
    return 'teeth' as const;
  };

  const applySpan = async (span: SpanPreset) => {
    const { abutments, pontics } = spanParts(span);
    let plan = planId !== NEW_PLAN ? planId : created.current.planId;
    if (!plan) {
      plan = (await treatmentPlansApi.create({ patient_id: patientId, title: planTitle.trim(), ...(encounterId ? { encounter_id: encounterId } : {}) })).id;
      created.current.planId = plan;
    }
    let phase = created.current.phaseId;
    if (!phase) {
      const detail = await treatmentPlansApi.get(plan);
      phase = [...(detail.phases ?? [])].sort((a, b) => a.sort_order - b.sort_order).at(-1)?.id;
      if (!phase) phase = (await treatmentPlansApi.addPhase(plan, { name: t('dental.presets.phase_name') })).id;
      created.current.phaseId = phase;
    }
    if (abutments.length > 0) await treatmentPlansApi.addItemsForTeeth(phase, { service_id: abutmentService, tooth_numbers: abutments });
    if (pontics.length > 0) await treatmentPlansApi.addItemsForTeeth(phase, { service_id: ponticService, tooth_numbers: pontics });
    return 'plan' as const;
  };

  const apply = async () => {
    if (!pending || saving) return;
    setSaving(true);
    setError(null);
    try {
      const change = pending.kind === 'span' ? await applySpan(pending.span) : await applyDentition(pending.preset);
      close();
      onChanged(change);
    } catch (err) {
      setError(isApiError(err) ? (Object.values(err.fieldErrors)[0] ?? err.message) : t('errors.unexpected'));
    } finally {
      setSaving(false);
    }
  };

  if (!canWriteChart && !canPlan) return null;

  const choose = (next: Pending) => {
    setMenuOpen(false);
    setError(null);
    setPending(next);
  };

  const dentitionPresets: DentitionPreset[] = ['primary', 'mixed', 'edentulous_upper', 'edentulous_lower'];
  const spanReady = !!abutmentService && !!ponticService && (planId !== NEW_PLAN || planTitle.trim().length > 0);

  const teethList = (name: string, numbers: readonly number[]) => (
    <ul aria-label={name} className="flex flex-wrap gap-ds-1" dir="ltr">
      {numbers.map((n) => (
        <li key={n} className="rounded-sm border border-border bg-surface-subtle px-ds-2 text-sm text-text">
          {label(n)}
        </li>
      ))}
    </ul>
  );

  const renderBody = (p: Pending) => {
    if (p.kind === 'dentition') {
      const affected = dentitionTeeth(p.preset);
      const review = p.preset.startsWith('edentulous') ? reviewOf(affected) : [];
      return (
        <div className="space-y-ds-4">
          <p className="text-md text-text-secondary">{t(`dental.presets.explain.${p.preset}`)}</p>
          <div className="space-y-ds-2">
            <p className="text-sm font-semibold text-text">{t('dental.presets.affected')}</p>
            {teethList(t('dental.presets.affected'), affected)}
          </div>
          {(p.preset === 'primary' || p.preset === 'mixed') && teeth.length > 0 && (
            <p className="text-sm text-text-secondary">{t('dental.presets.nothing_deleted')}</p>
          )}
          {review.length > 0 && (
            <Alert variant="warning">
              <p className="font-semibold">{t('dental.presets.review')}</p>
              <ul aria-label={t('dental.presets.review')} className="mt-ds-1 list-disc ps-ds-5">
                {review.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </Alert>
          )}
        </div>
      );
    }
    const { abutments, pontics } = spanParts(p.span);
    const serviceOptions = [{ value: '', label: '—' }, ...services.map((s) => ({ value: s.id, label: `${s.name} (${s.default_price})` }))];
    return (
      <div className="space-y-ds-4">
        <p className="text-md text-text-secondary">{t('dental.presets.explain.span')}</p>
        <div className="space-y-ds-2">
          <p className="text-sm font-semibold text-text">{t('dental.presets.abutments')}</p>
          {teethList(t('dental.presets.abutments'), abutments)}
        </div>
        {pontics.length > 0 && (
          <div className="space-y-ds-2">
            <p className="text-sm font-semibold text-text">{t('dental.presets.pontics')}</p>
            {teethList(t('dental.presets.pontics'), pontics)}
          </div>
        )}
        <Select
          name="preset_plan"
          label={t('dental.presets.plan')}
          value={planId}
          onChange={(e) => setPlanId(e.target.value)}
          options={[...plans.map((plan) => ({ value: plan.id, label: `${plan.plan_number} — ${plan.title}` })), { value: NEW_PLAN, label: t('dental.planned.dialog.new_plan') }]}
        />
        {planId === NEW_PLAN && (
          <Input name="preset_plan_title" required label={t('dental.planned.dialog.new_plan_title')} value={planTitle} onChange={(e) => setPlanTitle(e.target.value)} />
        )}
        <Select name="preset_abutment_service" required label={t('dental.presets.abutment_service')} value={abutmentService} onChange={(e) => setAbutmentService(e.target.value)} options={serviceOptions} />
        {pontics.length > 0 && (
          <Select name="preset_pontic_service" required label={t('dental.presets.pontic_service')} value={ponticService} onChange={(e) => setPonticService(e.target.value)} options={serviceOptions} />
        )}
      </div>
    );
  };

  const applyDisabled = !pending || (pending.kind === 'span' ? !spanReady : dentitionTeeth(pending.preset).length === 0);

  return (
    <>
      <Button ref={anchor} variant="secondary" size="sm" aria-haspopup="dialog" aria-expanded={menuOpen} onClick={() => setMenuOpen((open) => !open)}>
        {t('dental.presets.title')}
      </Button>
      <Popover open={menuOpen} onClose={() => setMenuOpen(false)} anchor={anchor} label={t('dental.presets.title')} className="w-[280px]">
        <div className="space-y-ds-3">
          {canWriteChart && (
            <div className="space-y-ds-1">
              <p className="text-sm font-semibold text-text-secondary">{t('dental.presets.chart_group')}</p>
              {dentitionPresets.map((preset) => (
                <Button
                  key={preset}
                  variant="ghost"
                  size="sm"
                  className="w-full justify-start"
                  disabled={dentitionTeeth(preset).length === 0}
                  onClick={() => choose({ kind: 'dentition', preset })}
                >
                  {t(`dental.presets.${preset}`)}
                </Button>
              ))}
            </div>
          )}
          {canPlan && (
            <div className="space-y-ds-1">
              <p className="text-sm font-semibold text-text-secondary">{t('dental.presets.span_group')}</p>
              {SPANS.map((span) => (
                <Button key={span.key} variant="ghost" size="sm" className="w-full justify-start" onClick={() => choose({ kind: 'span', span })}>
                  {spanName(span)}
                </Button>
              ))}
            </div>
          )}
        </div>
      </Popover>
      {pending && (
        <Modal
          open
          onClose={close}
          title={presetName(pending)}
          size="md"
          footer={
            <>
              <Button variant="secondary" onClick={close}>{t('common.cancel')}</Button>
              <Button isLoading={saving} disabled={applyDisabled} onClick={() => void apply()}>{t('dental.presets.apply')}</Button>
            </>
          }
        >
          <div className="space-y-ds-4">
            {error && <Alert variant="error">{error}</Alert>}
            {renderBody(pending)}
          </div>
        </Modal>
      )}
    </>
  );
}

export default PresetsMenu;
