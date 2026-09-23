import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as dentalApi from '../../api/dental';
import { isApiError } from '../../api/client';
import { usePermissions } from '../../hooks/usePermissions';
import { Button, Card, EmptyState, Skeleton, Toggle, useToast } from '../ui';
import Odontogram, { type LabelMode } from './Odontogram';
import ToothPanel from './ToothPanel';
import ConditionDialog from './ConditionDialog';
import ChartSettingsDialog from './ChartSettingsDialog';

export interface DentalChartSectionProps {
  patientId: string;
  encounterId?: string;
}

const LABEL_MODE_KEY = 'dental.labelMode';

const readLabelMode = (): LabelMode => {
  try {
    const stored = localStorage.getItem(LABEL_MODE_KEY);
    return stored === 'fdi' ? 'fdi' : 'universal';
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
  const [selectedToothId, setSelectedToothId] = useState<string | null>(null);
  const [labelMode, setLabelMode] = useState<LabelMode>(readLabelMode);
  const [conditionDialog, setConditionDialog] = useState<{ open: boolean; condition: dentalApi.ToothCondition | null }>({ open: false, condition: null });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  const selectTooth = (tooth: dentalApi.Tooth) => {
    setSelectedToothId(tooth.id);
    // The arch is tall; bring the detail panel into view once it has rendered.
    requestAnimationFrame(() => panelRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' }));
  };

  const load = useCallback(async () => {
    setLoading(true);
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

  const toggleLabelMode = () => {
    const next: LabelMode = labelMode === 'universal' ? 'fdi' : 'universal';
    setLabelMode(next);
    writeLabelMode(next);
  };

  const selectedTooth = teeth.find((t2) => t2.id === selectedToothId) ?? null;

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
          <Toggle checked={labelMode === 'fdi'} onChange={toggleLabelMode} aria-label={t('dental.toggle_label_mode')} label={t(`dental.label_mode.${labelMode}`)} />
          {canWrite && (
            <Button variant="secondary" size="sm" onClick={() => setSettingsOpen(true)}>
              {t('dental.settings_dialog.title')}
            </Button>
          )}
        </div>
      }
    >
      {!canWrite && <p className="mb-ds-3 text-md text-text-secondary">{t('dental.read_only_notice')}</p>}

      <Odontogram teeth={teeth} selectedToothId={selectedToothId} onSelect={selectTooth} labelMode={labelMode} />

      {!selectedTooth && <p className="mt-ds-4 text-center text-md text-text-secondary">{t('dental.select_hint')}</p>}

      {selectedTooth && (
        <div className="mt-ds-5" ref={panelRef}>
          <ToothPanel
            tooth={selectedTooth}
            canWrite={canWrite}
            onUpdated={(updated) => setTeeth((prev) => prev.map((t2) => (t2.id === updated.id ? { ...t2, ...updated } : t2)))}
            onAddCondition={() => setConditionDialog({ open: true, condition: null })}
            onEditCondition={(condition) => setConditionDialog({ open: true, condition })}
          />
        </div>
      )}

      {selectedTooth && (
        <ConditionDialog
          open={conditionDialog.open}
          tooth={selectedTooth}
          condition={conditionDialog.condition}
          encounterId={encounterId}
          onClose={() => setConditionDialog({ open: false, condition: null })}
          onSaved={() => {
            show({ variant: 'success', message: t(conditionDialog.condition ? 'dental.tooth_panel.condition_updated' : 'dental.tooth_panel.condition_added') });
            setConditionDialog({ open: false, condition: null });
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
