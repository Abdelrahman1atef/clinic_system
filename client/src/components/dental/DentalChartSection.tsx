import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { NotInPlanNotice } from '../plan/NotInPlanNotice';
import { useTranslation } from 'react-i18next';
import * as dentalApi from '../../api/dental';
import * as documentsApi from '../../api/documents';
import * as patientsApi from '../../api/patients';
import { isApiError } from '../../api/client';
import { usePermissions } from '../../hooks/usePermissions';
import { Button, Card, EmptyState, FilterBar, SegmentedControl, Select, Skeleton, cn, useToast } from '../ui';
import ToothChart from './ToothChart';
import ToothPanel from './ToothPanel';
import ConditionDialog from './ConditionDialog';
import ChartSettingsDialog from './ChartSettingsDialog';
import SelectionCard from './SelectionCard';
import PlanTeethDialog from '../treatment-plans/PlanTeethDialog';
import DentalSummary from './DentalSummary';
import { ToothDocumentsCard } from '../documents/ToothDocumentsCard';
import { ToothHistoryDrawer } from '../patients/ToothHistoryDrawer';
import { useDocumentsRefresh } from '../documents/documents-refresh';
import { kindForCondition, type InitialTooth } from './work';
import { LABEL_MODES, defaultChartType, printLabelMode, toothLabelOf, type LabelMode } from './teeth';
import { localToday } from '../../utils/date';
import { useToothLabelMode } from '../../hooks/useToothLabelMode';
import {
  ARCH_VIEWS, GROUP_FILTERS, REGION_FILTERS, STATUS_FILTERS, selectRegion, visibleTeeth, type ArchView, type RegionFilter,
} from './geometry';
import { CHART_STYLES, type ChartSelectExtra, type ChartStyle, type WorkView } from './chartView';
import { setPreference, usePreference } from '../../preferences/store';
import { useChartTouch, type ChartTouchTarget } from './useChartTouch';
import { ToothQuickActions } from './ToothQuickActions';
import { PresetsMenu, type PresetChange } from './PresetsMenu';
import { PlannedChanges } from './PlannedChanges';
import { summarizeChart } from './summary';
import { ImageMenu } from '../reports/ImageMenu';
import { ReportMenu } from '../reports/ReportMenu';
import { ExportMenu } from '../exchange/ExportMenu';
import { ImportMenu } from '../exchange/ImportMenu';
import type { ChartReportSource } from '../../reports/builders';

export interface DentalChartSectionProps {
  patientId: string;
  encounterId?: string;
  /** 011 US5 (T054) — whether *Plan procedure* may be offered from the selection card (the patient hub
   * passes `true`; the encounter's chart modal never does — modals do not stack). */
  allowPlan?: boolean;
  /** 013 B010-3: presets the adult/child choice when the chart is started (§10 rule 2). */
  patientDateOfBirth?: string | null;
  /** 015 R13: *Treat* on a condition — the host (the visit page) opens its procedure dialog with these values. */
  onTreat?: (initial: InitialTooth) => void;
  /** 018 R4: bump to reload the teeth in place (the selection stays) — the visit page does after a save that changes the chart. */
  refreshKey?: number;
  /** 018 R4: the teeth after every load or refresh, so the visit page can tick *Chart* and summarise the visit. */
  onTeethChange?: (teeth: dentalApi.Tooth[]) => void;
  /** 018 R4: a plan was created or extended from the chart (*Plan this tooth*). */
  onPlanChange?: () => void;
}

const WORK_VIEWS: readonly WorkView[] = ['existing', 'planned', 'both'];

/** 021 US13 (T122/T123 fix): the chart report's conditions/existing-work (from the loaded summary) and planned
 * work (per tooth with an open plan item) — findings are left empty here (this section has no visit context;
 * the visit's own report, `VisitReportSource`, already covers that encounter's findings). */
const chartReportSource = (
  patient: ChartReportSource['patient'],
  teeth: dentalApi.Tooth[],
  labelMode: LabelMode,
  t: (key: string, options?: Record<string, unknown>) => string
): ChartReportSource => {
  const summary = summarizeChart(teeth);
  // Audit 2026-10-25 CLN-02/CLN-06: Palmer prints as FDI (no bracket glyphs in the report font) and the report says which.
  const mode = printLabelMode(labelMode);
  return {
    patient,
    notation: t('reports.tooth_notation', { notation: t(`dental.label_mode.${mode}`) }),
    conditions: summary.by_type.map(({ condition, teeth: count }) => ({ label: t(`dental.condition_type.${condition}`), value: `${count}` })),
    existingWork: summary.by_kind.map(({ kind, teeth: count }) => ({ label: t(`dental.procedure_kind.${kind}`), value: `${count}` })),
    plannedWork: teeth
      .filter((tooth) => (tooth.planned?.length ?? 0) > 0)
      .map((tooth) => ({
        label: toothLabelOf(tooth.tooth_number, mode),
        value: [...new Set((tooth.planned ?? []).map((item) => (item.dental_kind ? t(`dental.procedure_kind.${item.dental_kind}`) : item.name)))].join(', '),
      })),
    findings: [],
  };
};

export function DentalChartSection({ patientId, encounterId, allowPlan = false, patientDateOfBirth, onTreat, refreshKey, onTeethChange, onPlanChange }: DentalChartSectionProps) {
  const { t, i18n } = useTranslation();
  const { can } = usePermissions();
  const { show } = useToast();
  const canWrite = can('dental_chart', 'write');
  const canRead = can('dental_chart', 'read');
  const canReadPlans = can('treatment_plans', 'read');
  const canReadDocuments = can('documents', 'read');
  const { version: documentsVersion } = useDocumentsRefresh();

  const [loading, setLoading] = useState(true);
  const [initialising, setInitialising] = useState(false);
  // 013 B010-3: adult or child from the start, preset the way the server would default it.
  const [initType, setInitType] = useState<'adult' | 'child'>(() => defaultChartType(patientDateOfBirth, localToday()));
  const [chart, setChart] = useState<dentalApi.DentalChart | null>(null);
  const [teeth, setTeeth] = useState<dentalApi.Tooth[]>([]);
  // FR-028: one id = single selection (tooth panel); two or more = the selection card.
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [filters, setFilters] = useState<ReadonlySet<RegionFilter>>(new Set());
  // 013 R8: shared with every other tooth view (typed tooth fields, documents) — not local to the chart.
  const [labelMode, setLabelMode] = useToothLabelMode();
  // 014 FR-046: the work view follows the user (per-user preference).
  const workView = usePreference('chart_work_view');
  // 016: the drawing style follows the user too.
  const chartStyle = usePreference('chart_style');
  // 016 R11: a top-view surface click pre-fills *Add condition* for that one tooth.
  const [surfaceHint, setSurfaceHint] = useState<{ toothId: string; surface: string } | null>(null);
  const [conditionDialog, setConditionDialog] = useState<{ open: boolean; condition: dentalApi.ToothCondition | null; bulk: boolean }>({ open: false, condition: null, bulk: false });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [planTeethOpen, setPlanTeethOpen] = useState(false);
  const [settingStatus, setSettingStatus] = useState(false);
  // 021 US2: the tooth whose history is open in the side sheet (from the tooth panel's *History*).
  const [historyTooth, setHistoryTooth] = useState<number | null>(null);
  // 015 R17: live X-ray/photo counts per tooth number — needs `documents:read`, reloaded on the documents-changed signal.
  const [toothCounts, setToothCounts] = useState<Record<string, number>>({});
  const panelRef = useRef<HTMLDivElement>(null);
  // 021 US13 (T122/T123 fix): the chart's own `<svg>` container — image download and the Print/Save PDF report.
  const chartRef = useRef<HTMLDivElement>(null);
  // 021 US8 (FR-050–FR-052, MVP v1.16 §10 rule 22 — display only): the arch switch, hidden wisdom teeth, the tooth's quick
  // actions at the finger (tap = compact, long press = all) and the pinch zoom.
  const [arch, setArch] = useState<ArchView>('both');
  const hideWisdom = usePreference('hide_wisdom_teeth');
  const [quick, setQuick] = useState<{ toothId: string; mode: 'quick' | 'all'; point: { x: number; y: number } } | null>(null);
  const [quickStatus, setQuickStatus] = useState(false);
  /** A tap waits for its click (the click selects the tooth, then the menu opens — so the tap's own press cannot close it). */
  const pendingTap = useRef<ChartTouchTarget | null>(null);
  /** A selection made by touch does not scroll the page to the panel — the menu at the finger is the panel. */
  const keepScroll = useRef(false);

  useEffect(() => {
    if (!canReadDocuments || !chart) {
      setToothCounts({});
      return;
    }
    let live = true;
    documentsApi.toothCounts(patientId).then((counts) => live && setToothCounts(counts ?? {})).catch(() => live && setToothCounts({}));
    return () => {
      live = false;
    };
  }, [canReadDocuments, patientId, chart, documentsVersion]);

  const markedTeeth = useMemo(() => new Map(Object.entries(toothCounts).map(([n, count]) => [Number(n), count] as const)), [toothCounts]);

  const selectTooth = useCallback((tooth: dentalApi.Tooth, additive: boolean, extra?: ChartSelectExtra) => {
    setFilters(new Set());
    setSelectedIds((prev) => (additive ? (prev.includes(tooth.id) ? prev.filter((id) => id !== tooth.id) : [...prev, tooth.id]) : [tooth.id]));
    // Only the last click's surface counts, and only while that tooth is the whole selection (see initialSurfaces below).
    setSurfaceHint(extra?.surface ? { toothId: tooth.id, surface: extra.surface } : null);
    // 021 US8: the click that ends a tap opens the tooth's quick actions at the finger.
    const tap = pendingTap.current;
    pendingTap.current = null;
    if (tap && tap.toothNumber === tooth.tooth_number) {
      setQuick({ toothId: tooth.id, mode: 'quick', point: tap.point });
      return;
    }
    if (keepScroll.current) {
      keepScroll.current = false;
      return;
    }
    // The arch is tall; bring the detail panel into view once it has rendered.
    requestAnimationFrame(() => panelRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' }));
  }, []);

  const toggleFilter = (filter: RegionFilter) => {
    const next = new Set(filters);
    if (next.has(filter)) next.delete(filter);
    else next.add(filter);
    setFilters(next);
    setSurfaceHint(null);
    // 021 US8: the filters pick among the teeth on screen (one arch, wisdom teeth hidden as the user chose).
    const selected = selectRegion(visibleTeeth(teeth, { hideWisdom, arch }), next);
    setSelectedIds(selected);
    // 014 P5 (S010-4): the selection card (below the chart) comes into view once a region picks several teeth.
    if (selected.length > 1) {
      const reduced = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      requestAnimationFrame(() => panelRef.current?.scrollIntoView?.({ behavior: reduced ? 'auto' : 'smooth', block: 'nearest' }));
    }
  };

  const clearSelection = () => {
    setSurfaceHint(null);
    setFilters(new Set());
    setSelectedIds([]);
  };

  const load = useCallback(async () => {
    setLoading(true);
    setSelectedIds([]);
    setSurfaceHint(null);
    setFilters(new Set());
    try {
      const chartResult = await dentalApi.getChart(patientId);
      setChart(chartResult);
      if (chartResult) {
        const teethResult = await dentalApi.listTeeth(chartResult.id);
        setTeeth(teethResult);
      } else {
        setTeeth([]);
      }
    } catch (err) {
      if (!isApiError(err)) throw err;
    } finally {
      setLoading(false);
    }
  }, [patientId]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!loading) onTeethChange?.(teeth);
    // Only a change of the teeth is news; the callback's identity is not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teeth, loading]);

  // 013 B010-2 (P7): after a save only the teeth reload — the selected tooth, its panel and cards stay open
  // and the chart is never swapped for a skeleton. Selection is by tooth id, so it survives the reload.
  const refreshTeeth = async () => {
    if (!chart) return;
    try {
      setTeeth(await dentalApi.listTeeth(chart.id));
    } catch (err) {
      show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
    }
  };

  // 021 US8 (FR-050): touch — a tap opens the compact menu once its click selected the tooth; a long press selects the
  // tooth and opens every action at once (its click is swallowed by the hook).
  const touch = useChartTouch({
    onTap: (target) => {
      pendingTap.current = target;
    },
    onLongPress: (target) => {
      const tooth = teeth.find((t2) => t2.tooth_number === target.toothNumber);
      if (!tooth) return;
      pendingTap.current = null;
      keepScroll.current = true;
      selectTooth(tooth, false);
      setQuick({ toothId: tooth.id, mode: 'all', point: target.point });
    },
  });

  // 018 R4: the visit page bumps `refreshKey` after a save that changes the chart; the first render is the load above.
  const lastRefreshKey = useRef(refreshKey);
  useEffect(() => {
    if (refreshKey === lastRefreshKey.current) return;
    lastRefreshKey.current = refreshKey;
    void refreshTeeth();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey]);

  const initChart = async () => {
    setInitialising(true);
    try {
      await dentalApi.initChart(patientId, { chart_type: initType });
      show({ variant: 'success', message: t('dental.chart_initialised') });
      await load();
    } catch (err) {
      show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
    } finally {
      setInitialising(false);
    }
  };

  // 015 R12 (S010-2b): one request for the selection; the teeth reload in place and the selection stays.
  const setSelectionStatus = async (status: dentalApi.ToothStatus) => {
    if (!chart || settingStatus) return;
    setSettingStatus(true);
    try {
      await dentalApi.setStatusBulk(chart.id, selectedTeeth.map((tooth) => tooth.id), status);
      show({ variant: 'success', message: t('dental.bulk_status_done', { count: selectedTeeth.length, status: t(`dental.tooth_status.${status}`) }) });
      await refreshTeeth();
    } catch (err) {
      show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
    } finally {
      setSettingStatus(false);
    }
  };

  const changeLabelMode = (next: LabelMode) => setLabelMode(next);

  const changeWorkView = (next: WorkView) => {
    setPreference('chart_work_view', next);
  };

  const changeChartStyle = (next: ChartStyle | null) => {
    if (next) setPreference('chart_style', next);
  };

  const selectedTeeth = teeth.filter((t2) => selectedIds.includes(t2.id));
  const selectedTooth = selectedTeeth.length === 1 ? selectedTeeth[0] : null;
  // 015 R17: a tooth with X-rays or photos shows its documents card before the panel; others keep it after.
  const documentsCardShown = can('documents', 'read') || can('documents', 'upload');
  const selectedToothMarked = !!selectedTooth && (markedTeeth.get(selectedTooth.tooth_number) ?? 0) > 0;
  const documentsCard = selectedTooth && (
    <div className="mt-ds-5">
      <ToothDocumentsCard patientId={patientId} toothNumber={selectedTooth.tooth_number} labelMode={labelMode} encounterId={encounterId} />
    </div>
  );
  const closeConditionDialog = () => setConditionDialog({ open: false, condition: null, bulk: false });

  // ---- 021 US8: the tooth's quick actions (tap / long press) -------------------------------------------------------
  const quickTooth = quick ? (teeth.find((t2) => t2.id === quick.toothId) ?? null) : null;
  const canPlanHere = allowPlan && can('treatment_plans', 'write');
  const showPanel = () => requestAnimationFrame(() => panelRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' }));
  const onlyQuickTooth = () => {
    if (!quickTooth) return;
    setFilters(new Set());
    setSurfaceHint(null);
    setSelectedIds([quickTooth.id]);
  };
  const quickActions = {
    onClose: () => setQuick(null),
    onAddCondition: () => {
      onlyQuickTooth();
      setQuick(null);
      setConditionDialog({ open: true, condition: null, bulk: false });
    },
    onHistory: () => {
      if (quickTooth) setHistoryTooth(quickTooth.tooth_number);
      setQuick(null);
    },
    onDetails: () => {
      onlyQuickTooth();
      setQuick(null);
      showPanel();
    },
    onMore: () => setQuick((current) => current && { ...current, mode: 'all' }),
    onToggleSelection: () => {
      if (quickTooth) {
        keepScroll.current = true;
        selectTooth(quickTooth, true);
      }
      setQuick(null);
    },
    onPlan: canPlanHere
      ? () => {
          onlyQuickTooth();
          setQuick(null);
          setPlanTeethOpen(true);
        }
      : undefined,
    onSetStatus: async (status: dentalApi.ToothStatus) => {
      if (!quickTooth || quickStatus) return;
      setQuickStatus(true);
      try {
        const saved = await dentalApi.updateTooth(quickTooth.id, { status, ...(quickTooth.updated_at ? { expected_updated_at: quickTooth.updated_at } : {}) });
        show({ variant: 'success', message: t('dental.tooth_panel.status_saved', { tooth: toothLabelOf(quickTooth.tooth_number, labelMode), status: t(`dental.tooth_status.${status}`) }) });
        const warnings = saved.warnings ?? [];
        if (warnings.length > 0) show({ variant: 'warning', message: warnings.map((key) => t(key)).join(' ') });
        setQuick(null);
        await refreshTeeth();
      } catch (err) {
        show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
      } finally {
        setQuickStatus(false);
      }
    },
  };

  // ---- 021 US8: presets (MVP v1.16 §10 rule 20) ---------------------------------------------------------------------
  const onPresetChanged = async (change: PresetChange) => {
    show({ variant: 'success', message: t(`dental.presets.done.${change}`) });
    clearSelection();
    if (change === 'plan') onPlanChange?.();
    if (change === 'chart') {
      try {
        const fresh = await dentalApi.getChart(patientId);
        if (fresh) setChart(fresh);
      } catch (err) {
        if (!isApiError(err)) throw err;
      }
    }
    await refreshTeeth();
  };

  if (!canRead) return null;

  if (loading) {
    return (
      <Card title={t('dental.section_title')}>
        <Skeleton variant="block" className="h-64" />
      </Card>
    );
  }

  if (!chart) {
    return (
      <Card title={t('dental.section_title')}>
        <EmptyState
          title={t('dental.empty_title')}
          description={t('dental.empty_description')}
          action={
            canWrite ? (
              <div className="flex flex-wrap items-end justify-center gap-ds-2">
                <Select
                  name="init_chart_type"
                  label={t('dental.settings_dialog.chart_type')}
                  value={initType}
                  onChange={(e) => setInitType(e.target.value as 'adult' | 'child')}
                  options={(['adult', 'child'] as const).map((type) => ({ value: type, label: t(`dental.chart_type.${type}`) }))}
                />
                <Button onClick={initChart} isLoading={initialising}>{t('dental.initialise')}</Button>
              </div>
            ) : undefined
          }
        />
      </Card>
    );
  }

  return (
    <Card
      title={t('dental.section_title')}
      actions={
        <>
          {/* 021 US8 (FR-053): presets — chart write for the dentition / edentulous ones, plan write for the spans. */}
          <PresetsMenu
            chart={chart}
            teeth={teeth}
            patientId={patientId}
            encounterId={encounterId}
            labelMode={labelMode}
            canWriteChart={canWrite}
            canPlan={canPlanHere}
            onChanged={(change) => void onPresetChanged(change)}
          />
          {/* 021 US7: every reader may open it for the display layers; the chart's own settings stay with chart write. */}
          <Button variant="secondary" size="sm" onClick={() => setSettingsOpen(true)}>
            {t('dental.settings_dialog.title')}
          </Button>
          {/* 021 US13 (T122/T123): download the chart as an image, or print/save the full chart report. */}
          <ImageMenu containerRef={chartRef} kind="chart_image" patientId={patientId} fileNamePrefix={`dental-chart-${patientId}`} />
          {/* 021 US14: FHIR/CSV/QR export, and importing another system's FHIR export, for this patient. */}
          <ExportMenu patientId={patientId} />
          <ImportMenu patientId={patientId} />
          <ReportMenu
            kind="chart"
            patientId={patientId}
            encounterId={encounterId}
            fileName={`dental-chart-${patientId}.pdf`}
            onPrint={() => window.print()}
            buildPdfBlob={async () => {
              // @react-pdf/renderer is a lazy chunk — never imported from a statically-reachable module.
              const [{ buildChartReportBlob }, patient] = await Promise.all([import('../../reports/ChartReport'), patientsApi.get(patientId)]);
              return buildChartReportBlob({ source: chartReportSource(patient, teeth, labelMode, t), can, rtl: i18n.language === 'ar', t });
            }}
          />
        </>
      }
    >
      <NotInPlanNotice module="dental.chart" className="mb-ds-3" />
      {!canWrite && <p className="mb-ds-3 text-md text-text-secondary">{t('dental.read_only_notice')}</p>}

      {/* Chart controls, each with a caption, in one toolbar under the title. */}
      <div className="mb-ds-4 flex flex-wrap items-end gap-x-ds-6 gap-y-ds-3 border-b border-border pb-ds-4">
        {canReadPlans && (
          <div className="flex flex-col gap-ds-1">
            <span className="text-sm font-medium text-text-secondary">{t('dental.work_view.title')}</span>
            <div className="flex items-center gap-ds-1" role="group" aria-label={t('dental.work_view.title')}>
              {WORK_VIEWS.map((view) => (
                <Button
                  key={view}
                  size="sm"
                  variant={workView === view ? 'primary' : 'secondary'}
                  aria-pressed={workView === view}
                  onClick={() => changeWorkView(view)}
                >
                  {t(`dental.work_view.${view}`)}
                </Button>
              ))}
            </div>
          </div>
        )}
        <div className="flex flex-col gap-ds-1">
          <span className="text-sm font-medium text-text-secondary">{t('dental.chart_style.title')}</span>
          <SegmentedControl
            name="chart_style"
            aria-label={t('dental.chart_style.title')}
            size="sm"
            options={CHART_STYLES.map((style) => ({ value: style, label: t(`dental.chart_style.${style}`) }))}
            value={chartStyle}
            onChange={changeChartStyle}
          />
        </div>
        {/* 021 US8 (FR-050): show one arch or both (display only). */}
        <div className="flex flex-col gap-ds-1">
          <span className="text-sm font-medium text-text-secondary">{t('dental.arch.title')}</span>
          <SegmentedControl
            name="chart_arch"
            aria-label={t('dental.arch.title')}
            size="sm"
            options={ARCH_VIEWS.map((view) => ({ value: view, label: t(`dental.arch.${view}`) }))}
            value={arch}
            onChange={(next) => next && setArch(next)}
          />
        </div>
        <div className="flex flex-col gap-ds-1">
          <span className="text-sm font-medium text-text-secondary">{t('dental.toggle_label_mode')}</span>
          <Select
            name="label_mode"
            aria-label={t('dental.toggle_label_mode')}
            value={labelMode}
            onChange={(e) => changeLabelMode(e.target.value as LabelMode)}
            options={LABEL_MODES.map((mode) => ({ value: mode, label: t(`dental.label_mode.${mode}`) }))}
          />
        </div>
      </div>

      <FilterBar className="mb-ds-4 items-center justify-center">
        <span className="text-sm text-text-secondary">{t('dental.filters.label')}</span>
        {REGION_FILTERS.map((filter) => (
          <Button
            key={filter}
            size="sm"
            variant={filters.has(filter) ? 'primary' : 'secondary'}
            aria-pressed={filters.has(filter)}
            onClick={() => toggleFilter(filter)}
          >
            {t(`dental.filters.${filter}`)}
          </Button>
        ))}
        <Button size="sm" variant="ghost" onClick={clearSelection} disabled={selectedIds.length === 0 && filters.size === 0}>
          {t('dental.filters.clear')}
        </Button>
      </FilterBar>
      {/* 021 US8 (FR-051): by status and by group of teeth — combined with the regions above. */}
      <FilterBar className="mb-ds-4 items-center justify-center">
        {([['status', STATUS_FILTERS], ['groups', GROUP_FILTERS]] as const).map(([group, list]) => (
          <div key={group} className="flex flex-wrap items-center gap-ds-1" role="group" aria-label={t(`dental.filters.${group}_label`)}>
            <span className="text-sm text-text-secondary">{t(`dental.filters.${group}_label`)}</span>
            {list.map((filter: RegionFilter) => (
              <Button
                key={filter}
                size="sm"
                variant={filters.has(filter) ? 'primary' : 'secondary'}
                aria-pressed={filters.has(filter)}
                onClick={() => toggleFilter(filter)}
              >
                {t(`dental.filters.${filter}`)}
              </Button>
            ))}
          </div>
        ))}
      </FilterBar>

      {/* 021 US8 (FR-050): pinch to zoom 50–300 % on a tablet, with a way back; the chart itself stays left to right. */}
      {touch.zoomed && (
        <div className="mb-ds-2 flex justify-end">
          <Button size="sm" variant="secondary" onClick={touch.reset}>
            {t('dental.zoom.reset', { percent: Math.round(touch.scale * 100) })}
          </Button>
        </div>
      )}
      <div dir="ltr" ref={chartRef} className={cn('touch-pan-x touch-pan-y', touch.zoomed && 'overflow-auto')} data-testid="chart-touch" {...touch.handlers}>
        <div style={touch.zoomed ? { transform: `scale(${touch.scale})`, transformOrigin: touch.scale > 1 ? '0 0' : '50% 0' } : undefined}>
          <ToothChart
            teeth={visibleTeeth(teeth, { hideWisdom, selectedIds, arch })}
            selectedToothIds={selectedIds}
            onSelect={selectTooth}
            onClear={clearSelection}
            labelMode={labelMode}
            view={canReadPlans ? workView : 'existing'}
            showPlanned={canReadPlans}
            markedTeeth={markedTeeth}
          />
        </div>
      </div>

      <ToothQuickActions
        tooth={quickTooth}
        mode={quick?.mode ?? 'quick'}
        point={quick?.point ?? { x: 0, y: 0 }}
        labelMode={labelMode}
        canWrite={canWrite}
        selected={!!quickTooth && selectedIds.includes(quickTooth.id)}
        settingStatus={quickStatus}
        {...quickActions}
        onSetStatus={(status) => void quickActions.onSetStatus(status)}
      />

      {selectedTeeth.length === 0 && (
        <p className="mt-ds-4 text-center text-md text-text-secondary">
          {t('dental.select_hint')} {t('dental.selection.hint')}
        </p>
      )}

      <div className="mt-ds-5">
        <DentalSummary teeth={teeth} labelMode={labelMode} />
      </div>

      {/* 021 US8 (FR-056): what the open plans will change, tooth by tooth. */}
      {canReadPlans && (
        <div className="mt-ds-5 empty:hidden">
          <PlannedChanges teeth={teeth} labelMode={labelMode} />
        </div>
      )}

      {selectedTooth && documentsCardShown && selectedToothMarked && documentsCard}

      {selectedTooth && (
        <div className="mt-ds-5" ref={panelRef}>
          <ToothPanel
            tooth={selectedTooth}
            labelMode={labelMode}
            canWrite={canWrite}
            onUpdated={(updated) => setTeeth((prev) => prev.map((t2) => (t2.id === updated.id ? { ...t2, ...updated } : t2)))}
            onAddCondition={() => setConditionDialog({ open: true, condition: null, bulk: false })}
            onEditCondition={(condition) => setConditionDialog({ open: true, condition, bulk: false })}
            onTreat={
              onTreat && canWrite
                ? (condition) =>
                    onTreat({
                      tooth_number: selectedTooth.tooth_number,
                      surfaces: condition.surfaces,
                      kind: kindForCondition(condition.condition),
                      resolves_condition_ids: [condition.id],
                    })
                : undefined
            }
            onPlan={allowPlan && can('treatment_plans', 'write') ? () => setPlanTeethOpen(true) : undefined}
            onHistory={() => setHistoryTooth(selectedTooth.tooth_number)}
          />
        </div>
      )}

      {selectedTooth && documentsCardShown && !selectedToothMarked && documentsCard}

      {selectedTeeth.length > 1 && (
        <div className="mt-ds-5" ref={panelRef}>
          <SelectionCard
            teeth={selectedTeeth}
            labelMode={labelMode}
            canWrite={canWrite}
            allowPlan={allowPlan}
            onAddCondition={() => setConditionDialog({ open: true, condition: null, bulk: true })}
            onPlanProcedure={() => setPlanTeethOpen(true)}
            onSetStatus={(status) => void setSelectionStatus(status)}
            settingStatus={settingStatus}
            onClear={clearSelection}
          />
        </div>
      )}

      {selectedTeeth.length > 0 && (
        <ConditionDialog
          open={conditionDialog.open}
          tooth={selectedTooth}
          condition={conditionDialog.condition}
          bulk={conditionDialog.bulk ? { chartId: chart.id, teeth: selectedTeeth } : null}
          initialSurfaces={selectedTooth && surfaceHint?.toothId === selectedTooth.id ? [surfaceHint.surface] : undefined}
          encounterId={encounterId}
          onClose={closeConditionDialog}
          onSaved={(saved) => {
            const message = Array.isArray(saved)
              ? t('dental.tooth_panel.conditions_added', { count: saved.length })
              : t(conditionDialog.condition ? 'dental.tooth_panel.condition_updated' : 'dental.tooth_panel.condition_added');
            show({ variant: 'success', message });
            // 021 (MVP v1.16 §10 rule 19): a save that contradicts the tooth still succeeds, with a warning.
            const warnings = saved.warnings ?? [];
            if (warnings.length > 0) show({ variant: 'warning', message: warnings.map((key) => t(key)).join(' ') });
            closeConditionDialog();
            // 010 FR-029: only a bulk add clears the selection.
            if (Array.isArray(saved)) clearSelection();
            void refreshTeeth();
          }}
        />
      )}

      {allowPlan && selectedTeeth.length > 0 && (
        <PlanTeethDialog
          open={planTeethOpen}
          patientId={patientId}
          teeth={selectedTeeth}
          encounterId={encounterId}
          onClose={() => setPlanTeethOpen(false)}
          onSaved={() => {
            setPlanTeethOpen(false);
            onPlanChange?.();
            show({ variant: 'success', message: t('dental.planned.dialog.added_toast', { count: selectedTeeth.length }) });
            clearSelection();
            void refreshTeeth();
          }}
        />
      )}

      <ToothHistoryDrawer open={historyTooth !== null} patientId={patientId} toothNumber={historyTooth} onClose={() => setHistoryTooth(null)} />

      <ChartSettingsDialog
        open={settingsOpen}
        chart={chart}
        canWrite={canWrite}
        onClose={() => setSettingsOpen(false)}
        onSaved={(updated) => {
          setChart(updated);
          setSettingsOpen(false);
          show({ variant: 'success', message: t('dental.settings_dialog.saved') });
          // A child → adult switch adds teeth: reload them, keep the selection.
          void (async () => {
            try {
              setTeeth(await dentalApi.listTeeth(updated.id));
            } catch (err) {
              show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
            }
          })();
        }}
      />
    </Card>
  );
}

export default DentalChartSection;
