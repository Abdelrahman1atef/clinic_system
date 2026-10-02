import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import * as dentalApi from '../../api/dental';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { CHART_LAYERS, setPreference, usePreference, type ChartLayer } from '../../preferences/store';
import { Alert, Button, Checkbox, Modal, Select, Textarea } from '../ui';

export interface ChartSettingsDialogProps {
  open: boolean;
  chart: dentalApi.DentalChart;
  /** The chart's own settings (type, notes) need Dental Chart Write; the display layers are every reader's own. */
  canWrite?: boolean;
  onClose: () => void;
  onSaved: (chart: dentalApi.DentalChart) => void;
}

const CHART_TYPES: dentalApi.DentalChartType[] = ['adult', 'child'];

/** 021 US7 (MVP v1.16 §10 rule 22): the display layers offered so far — the orthodontic markers (US8 adds pulp and bone). */
const OFFERED_LAYERS: readonly ChartLayer[] = ['ortho'];

export function ChartSettingsDialog({ open, chart, canWrite = true, onClose, onSaved }: ChartSettingsDialogProps) {
  const { t } = useTranslation();
  const form = useFieldErrors();
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState({ chart_type: chart.chart_type, notes: chart.notes ?? '' });
  const layers = usePreference('chart_layers');

  useEffect(() => {
    if (open) {
      form.reset();
      setDraft({ chart_type: chart.chart_type, notes: chart.notes ?? '' });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, chart]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    form.reset();
    try {
      const saved = await dentalApi.updateChart(chart.id, { chart_type: draft.chart_type, notes: draft.notes || undefined });
      onSaved(saved);
    } catch (err) {
      form.setFromError(err);
    } finally {
      setSaving(false);
    }
  };

  // A layer is a per-user preference (display only, MVP v1.16 §10 rule 22): it applies at once, kept in the list's order.
  const toggleLayer = (layer: ChartLayer, on: boolean) =>
    setPreference('chart_layers', CHART_LAYERS.filter((l) => (l === layer ? on : layers.includes(l))));

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('dental.settings_dialog.title')}
      footer={
        canWrite ? (
          <>
            <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="submit" form="chart-settings-form" isLoading={saving}>{t('dental.settings_dialog.submit')}</Button>
          </>
        ) : (
          <Button variant="secondary" onClick={onClose}>{t('common.close')}</Button>
        )
      }
    >
      <div className="space-y-ds-5">
        {canWrite && (
          <form id="chart-settings-form" onSubmit={submit} className="space-y-ds-4" noValidate>
            {form.banner && <Alert variant="error">{form.banner}</Alert>}
            <Select
              name="chart_type"
              label={t('dental.settings_dialog.chart_type')}
              value={draft.chart_type}
              error={form.fieldErrors.chart_type}
              onChange={(e) => setDraft({ ...draft, chart_type: e.target.value as dentalApi.DentalChartType })}
              options={CHART_TYPES.map((c) => ({ value: c, label: t(`dental.chart_type.${c}`) }))}
            />
            <Textarea
              name="notes"
              label={t('dental.settings_dialog.notes')}
              value={draft.notes}
              onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
              rows={3}
            />
          </form>
        )}
        {/* 021 US7: what the chart draws for this user — saved with their preferences, nothing on the chart changes. */}
        <div className="space-y-ds-2" role="group" aria-labelledby="chart-display-title">
          <p id="chart-display-title" className="text-md font-semibold text-text">{t('dental.settings_dialog.display')}</p>
          <p className="text-sm text-text-secondary">{t('dental.settings_dialog.display_hint')}</p>
          {OFFERED_LAYERS.map((layer) => (
            <Checkbox
              key={layer}
              name={`chart-layer-${layer}`}
              label={t(`dental.settings_dialog.layers.${layer}`)}
              checked={layers.includes(layer)}
              onChange={(e) => toggleLayer(layer, e.target.checked)}
            />
          ))}
        </div>
      </div>
    </Modal>
  );
}

export default ChartSettingsDialog;
