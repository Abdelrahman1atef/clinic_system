import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as dentalApi from '../../api/dental';
import { isApiError } from '../../api/client';
import { usePermissions } from '../../hooks/usePermissions';
import { Button, Card, EmptyState, FilterBar, Select, Skeleton, useToast } from '../ui';
import Odontogram from './Odontogram';
import ToothPanel from './ToothPanel';
import ConditionDialog from './ConditionDialog';
import ChartSettingsDialog from './ChartSettingsDialog';
import SelectionCard from './SelectionCard';
import DentalSummary from './DentalSummary';
import { LABEL_MODES, type LabelMode } from './teeth';
import { REGION_FILTERS, selectRegion, type RegionFilter } from './geometry';

export interface DentalChartSectionProps {
  patientId: string;
  encounterId?: string;
}

const LABEL_MODE_KEY = 'dental.labelMode';

const readLabelMode = (): LabelMode => {
  try {
    const stored = localStorage.getItem(LABEL_MODE_KEY);
    return (LABEL_MODES as readonly string[]).includes(stored ?? '') ? (stored as LabelMode) : 'universal';
  } catch {
    return 'universal';
  }
};

const writeLabelMode = (mode: LabelMode) => {
  try {
    localStorage.setItem(LABEL_MODE_KEY, mode);
  } catch {
    // ignore — per-viewer convenience only
  }
};

export function DentalChartSection({ patientId, encounterId }: DentalChartSectionProps) {
  const { t } = useTranslation();
  const { can } = usePermissions();
  const { show } = useToast();
  const canWrite = can('dental_chart', 'write');
  const canRead = can('dental_chart', 'read');

  const [loading, setLoading] = useState(true);
  const [initialising, setInitialising] = useState(false);
  const [chart, setChart] = useState<dentalApi.DentalChart | null>(null);
  const [teeth, setTeeth] = useState<dentalApi.Tooth[]>([]);
  // FR-028: one id = single selection (tooth panel); two or more = the selection card.
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [filters, setFilters] = useState<ReadonlySet<RegionFilter>>(new Set());
  const [labelMode, setLabelMode] = useState<LabelMode>(readLabelMode);
  const [conditionDialog, setConditionDialog] = useState<{ open: boolean; condition: dentalApi.ToothCondition | null; bulk: boolean }>({ open: false, condition: null, bulk: false });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  const selectTooth = (tooth: dentalApi.Tooth, additive: boolean) => {
    setFilters(new Set());
    setSelectedIds((prev) => (additive ? (prev.includes(tooth.id) ? prev.filter((id) => id !== tooth.id) : [...prev, tooth.id]) : [tooth.id]));
    // The arch is tall; bring the detail panel into view once it has rendered.
    requestAnimationFrame(() => panelRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' }));
  };

  const toggleFilter = (filter: RegionFilter) => {
    const next = new Set(filters);
    if (next.has(filter)) next.delete(filter);
    else next.add(filter);
    setFilters(next);
    setSelectedIds(selectRegion(teeth, next));
  };

  const clearSelection = () => {
    setFilters(new Set());
    setSelectedIds([]);
  };

  const load = useCallback(async () => {
    setLoading(true);
    setSelectedIds([]);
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

  const initChart = async () => {
    setInitialising(true);
    try {
      await dentalApi.initChart(patientId);
      show({ variant: 'success', message: t('dental.chart_initialised') });
      await load();
    } catch {
      show({ variant: 'error', message: t('errors.unexpected') });
    } finally {
      setInitialising(false);
    }
  };

  const changeLabelMode = (next: LabelMode) => {
    setLabelMode(next);
    writeLabelMode(next);
  };

  const selectedTeeth = teeth.filter((t2) => selectedIds.includes(t2.id));
  const selectedTooth = selectedTeeth.length === 1 ? selectedTeeth[0] : null;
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
              <Button onClick={initChart} isLoading={initialising}>{t('dental.initialise')}</Button>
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
        <div className="flex items-center gap-ds-3">
          <Select
            name="label_mode"
            aria-label={t('dental.toggle_label_mode')}
            value={labelMode}
            onChange={(e) => changeLabelMode(e.target.value as LabelMode)}
            options={LABEL_MODES.map((mode) => ({ value: mode, label: t(`dental.label_mode.${mode}`) }))}
          />
          {canWrite && (
            <Button variant="secondary" size="sm" onClick={() => setSettingsOpen(true)}>
              {t('dental.settings_dialog.title')}
            </Button>
          )}
        </div>
      }
    >
      {!canWrite && <p className="mb-ds-3 text-md text-text-secondary">{t('dental.read_only_notice')}</p>}

      <FilterBar className="mb-ds-3 items-center justify-center">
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

      <Odontogram teeth={teeth} selectedToothIds={selectedIds} onSelect={selectTooth} labelMode={labelMode} />

      {selectedTeeth.length === 0 && (
        <p className="mt-ds-4 text-center text-md text-text-secondary">
          {t('dental.select_hint')} {t('dental.selection.hint')}
        </p>
      )}

      <div className="mt-ds-5">
        <DentalSummary teeth={teeth} />
      </div>

      {selectedTooth && (
        <div className="mt-ds-5" ref={panelRef}>
          <ToothPanel
            tooth={selectedTooth}
            labelMode={labelMode}
            canWrite={canWrite}
            onUpdated={(updated) => setTeeth((prev) => prev.map((t2) => (t2.id === updated.id ? { ...t2, ...updated } : t2)))}
            onAddCondition={() => setConditionDialog({ open: true, condition: null, bulk: false })}
            onEditCondition={(condition) => setConditionDialog({ open: true, condition, bulk: false })}
          />
        </div>
      )}

      {selectedTeeth.length > 1 && (
        <div className="mt-ds-5" ref={panelRef}>
          <SelectionCard
            teeth={selectedTeeth}
            labelMode={labelMode}
            canWrite={canWrite}
            onAddCondition={() => setConditionDialog({ open: true, condition: null, bulk: true })}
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
          encounterId={encounterId}
          onClose={closeConditionDialog}
          onSaved={(saved) => {
            const message = Array.isArray(saved)
              ? t('dental.tooth_panel.conditions_added', { count: saved.length })
              : t(conditionDialog.condition ? 'dental.tooth_panel.condition_updated' : 'dental.tooth_panel.condition_added');
            show({ variant: 'success', message });
            closeConditionDialog();
            load();
          }}
        />
      )}

      <ChartSettingsDialog
        open={settingsOpen}
        chart={chart}
        onClose={() => setSettingsOpen(false)}
        onSaved={(updated) => {
          setChart(updated);
          setSettingsOpen(false);
          show({ variant: 'success', message: t('dental.settings_dialog.saved') });
          load();
        }}
      />
    </Card>
  );
}

export default DentalChartSection;
