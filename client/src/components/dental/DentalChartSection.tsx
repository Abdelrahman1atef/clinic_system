import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as dentalApi from '../../api/dental';
import * as documentsApi from '../../api/documents';
import { isApiError } from '../../api/client';
import { usePermissions } from '../../hooks/usePermissions';
import { Button, Card, EmptyState, FilterBar, SegmentedControl, Select, Skeleton, useToast } from '../ui';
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
import { LABEL_MODES, defaultChartType, type LabelMode } from './teeth';
import { localToday } from '../../utils/date';
import { useToothLabelMode } from '../../hooks/useToothLabelMode';
import { REGION_FILTERS, selectRegion, type RegionFilter } from './geometry';
import { CHART_STYLES, type ChartSelectExtra, type ChartStyle, type WorkView } from './chartView';
import { setPreference, usePreference } from '../../preferences/store';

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

export function DentalChartSection({ patientId, encounterId, allowPlan = false, patientDateOfBirth, onTreat, refreshKey, onTeethChange, onPlanChange }: DentalChartSectionProps) {
  const { t } = useTranslation();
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
    // The arch is tall; bring the detail panel into view once it has rendered.
    requestAnimationFrame(() => panelRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' }));
  }, []);

  const toggleFilter = (filter: RegionFilter) => {
    const next = new Set(filters);
    if (next.has(filter)) next.delete(filter);
    else next.add(filter);
    setFilters(next);
    setSurfaceHint(null);
    const selected = selectRegion(teeth, next);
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
        // 021 US7: every reader may open it for the display layers; the chart's own settings stay with chart write.
        <Button variant="secondary" size="sm" onClick={() => setSettingsOpen(true)}>
          {t('dental.settings_dialog.title')}
        </Button>
      }
    >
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

      <ToothChart
        teeth={teeth}
        selectedToothIds={selectedIds}
        onSelect={selectTooth}
        labelMode={labelMode}
        view={canReadPlans ? workView : 'existing'}
        showPlanned={canReadPlans}
        markedTeeth={markedTeeth}
      />

      {selectedTeeth.length === 0 && (
        <p className="mt-ds-4 text-center text-md text-text-secondary">
          {t('dental.select_hint')} {t('dental.selection.hint')}
        </p>
      )}

      <div className="mt-ds-5">
        <DentalSummary teeth={teeth} />
      </div>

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
