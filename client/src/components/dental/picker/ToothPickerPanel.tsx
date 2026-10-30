import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as dentalApi from '../../../api/dental';
import { usePermissions } from '../../../hooks/usePermissions';
import { useToothLabelMode } from '../../../hooks/useToothLabelMode';
import { Badge, Button, SegmentedControl, Select, Skeleton } from '../../ui';
import type { ChartSelectExtra } from '../chartView';
import { REGION_FILTERS, selectRegion, type RegionFilter } from '../geometry';
import { LABEL_MODES, TEETH, blankTeeth, readingOrderOf, toothLabel, type LabelMode } from '../teeth';
import ToothChart from '../ToothChart';

type Dentition = 'permanent' | 'deciduous' | 'mixed';
const DENTITIONS: readonly Dentition[] = ['permanent', 'deciduous', 'mixed'];

export interface ToothPickerPanelProps {
  mode: 'single' | 'multiple';
  /** Stored §10 numbers. */
  value: readonly number[];
  /** single: fires on the click; multiple: on *Use selection*. */
  onConfirm: (teeth: number[]) => void;
  /** *Back*. */
  onCancel: () => void;
  patientId: string;
  /** v1.53: no longer decides the dentition (the picker shows both); kept so the dialogs' calls stay as they are. */
  patientDateOfBirth?: string | null;
  /** Already-loaded chart teeth — skips loading. */
  teeth?: dentalApi.Tooth[];
}


/**
 * 016 US3 (research R12): pick teeth on the chart instead of typing numbers. It replaces the body of the dialog it
 * sits in (the kit `Modal` does not stack), draws the chart in the user's style and never creates a chart. Without
 * `dental_chart:read` — or for a patient with no chart — it shows a blank dentition and makes no request.
 * v1.53 (owner decision 2026-10-30, MVP §10): it opens on *Mixed* — the permanent and primary teeth together, whatever the
 * patient's age or chart type; the teeth the chart has no record of are drawn blank (a service on one adds it to the chart).
 * *Permanent* / *Primary* narrow the view.
 */
export function ToothPickerPanel({ mode, value, onConfirm, onCancel, patientId, teeth: given }: ToothPickerPanelProps) {
  const { t } = useTranslation();
  const { can } = usePermissions();
  const [labelMode, setLabelMode] = useToothLabelMode();
  const canRead = can('dental_chart', 'read');
  const [loaded, setLoaded] = useState<dentalApi.Tooth[] | null | undefined>(undefined); // undefined = loading, null = no chart
  const needsLoad = !given && canRead;

  useEffect(() => {
    if (!needsLoad) return;
    let live = true;
    dentalApi
      .getChart(patientId)
      .then((chart) => (chart ? dentalApi.listTeeth(chart.id) : null))
      .then((list) => live && setLoaded(list))
      .catch(() => live && setLoaded(null));
    return () => {
      live = false;
    };
  }, [needsLoad, patientId]);

  const source: dentalApi.Tooth[] | null = given ?? (needsLoad ? (loaded === undefined ? null : loaded) : null);
  const loading = needsLoad && loaded === undefined;

  const [dentition, setDentition] = useState<Dentition | null>(null);
  const activeDentition: Dentition = dentition ?? 'mixed';

  const displayed = useMemo(() => {
    const charted = (source ?? []).filter((tooth) => activeDentition === 'mixed' || tooth.dentition === activeDentition);
    const known = new Set(charted.map((tooth) => tooth.tooth_number));
    return [...charted, ...blankTeeth(activeDentition).filter((tooth) => !known.has(tooth.tooth_number))];
  }, [source, activeDentition]);
  const displayedNumbers = useMemo(() => new Set(displayed.map((tooth) => tooth.tooth_number)), [displayed]);

  const [selected, setSelected] = useState<number[]>(() => [...value]);
  const [filters, setFilters] = useState<ReadonlySet<RegionFilter>>(new Set());
  const [anchor, setAnchor] = useState<number | null>(null);

  const onSelect = useCallback(
    (tooth: dentalApi.Tooth, _additive: boolean, extra?: ChartSelectExtra) => {
      const n = tooth.tooth_number;
      if (mode === 'single') {
        onConfirm([n]);
        return;
      }
      setFilters(new Set());
      setSelected((prev) => {
        const next = new Set(prev);
        if (extra?.range && anchor !== null && anchor !== n) {
          const order = readingOrderOf(displayed).map((d) => d.tooth_number);
          const [from, to] = [order.indexOf(anchor), order.indexOf(n)].sort((a, b) => a - b);
          if (from >= 0) order.slice(from, to + 1).forEach((number) => next.add(number));
        } else if (next.has(n)) next.delete(n);
        else next.add(n);
        return [...next];
      });
      setAnchor(n);
    },
    [mode, onConfirm, anchor, displayed],
  );

  const toggleFilter = (filter: RegionFilter) => {
    const next = new Set(filters);
    if (next.has(filter)) next.delete(filter);
    else next.add(filter);
    setFilters(next);
    // v1.53: on a patient's chart a region picks the teeth the chart has (not the blank other set); without one, all shown.
    const charted = displayed.filter((tooth) => !tooth.id.startsWith('blank-'));
    const pool = charted.length > 0 ? charted : displayed;
    const picked = selectRegion(pool, next).map((id) => pool.find((tooth) => tooth.id === id)!.tooth_number);
    // Numbers hidden by the dentition view stay selected.
    setSelected((prev) => [...prev.filter((n) => !displayedNumbers.has(n)), ...picked]);
  };

  const clear = () => {
    setFilters(new Set());
    setSelected([]);
    setAnchor(null);
  };

  const selectedIds = useMemo(
    () => (mode === 'multiple' ? displayed.filter((tooth) => selected.includes(tooth.tooth_number)).map((tooth) => tooth.id) : displayed.filter((tooth) => value.includes(tooth.tooth_number)).map((tooth) => tooth.id)),
    [mode, displayed, selected, value],
  );

  const badges = readingOrderOf(selected.flatMap((n) => (TEETH.get(n) ? [TEETH.get(n)!] : [])));

  return (
    <div className="space-y-ds-4" data-testid="tooth-picker">
      <div>
        <h3 className="text-lg font-semibold text-text">{t(mode === 'single' ? 'dental.picker.title_single' : 'dental.picker.title_multiple')}</h3>
        <p className="text-sm text-text-secondary">{t(mode === 'single' ? 'dental.picker.hint_single' : 'dental.picker.hint_multiple')}</p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-ds-3">
        <SegmentedControl
          name="picker_dentition"
          aria-label={t('dental.settings_dialog.chart_type')}
          size="sm"
          options={DENTITIONS.map((d) => ({ value: d, label: t(`dental.picker.dentition.${d}`) }))}
          value={activeDentition}
          onChange={(next) => next && setDentition(next)}
        />
        <Select
          name="picker_label_mode"
          aria-label={t('dental.toggle_label_mode')}
          value={labelMode}
          onChange={(e) => setLabelMode(e.target.value as LabelMode)}
          options={LABEL_MODES.map((m) => ({ value: m, label: t(`dental.label_mode.${m}`) }))}
        />
      </div>

      {mode === 'multiple' && (
        <div className="flex flex-wrap items-center justify-center gap-ds-2">
          {REGION_FILTERS.map((filter) => (
            <Button key={filter} size="sm" variant={filters.has(filter) ? 'primary' : 'secondary'} aria-pressed={filters.has(filter)} onClick={() => toggleFilter(filter)}>
              {t(`dental.filters.${filter}`)}
            </Button>
          ))}
          <Button size="sm" variant="ghost" onClick={clear} disabled={selected.length === 0 && filters.size === 0}>
            {t('dental.filters.clear')}
          </Button>
        </div>
      )}

      {loading ? (
        <div aria-label={t('dental.picker.loading')}>
          <Skeleton variant="block" className="h-64" />
        </div>
      ) : (
        <ToothChart teeth={displayed} selectedToothIds={selectedIds} onSelect={onSelect} labelMode={labelMode} compact />
      )}

      {mode === 'multiple' && (
        <div className="flex flex-wrap items-center gap-ds-2" data-testid="picker-selected">
          <span className="text-sm text-text-secondary">{t('dental.picker.selected')}:</span>
          {badges.length === 0 ? (
            <span className="text-sm text-text-faint">{t('dental.picker.none')}</span>
          ) : (
            badges.map((info) => (
              <Badge key={info.number} variant="info">
                {toothLabel(info, labelMode)}
              </Badge>
            ))
          )}
        </div>
      )}

      <div className="flex justify-end gap-ds-2">
        <Button variant="secondary" onClick={onCancel}>
          {t('dental.picker.back')}
        </Button>
        {mode === 'multiple' && <Button onClick={() => onConfirm([...selected].sort((a, b) => a - b))}>{t('dental.picker.confirm')}</Button>}
      </div>
    </div>
  );
}

export default ToothPickerPanel;
