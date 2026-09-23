import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import * as dentalApi from '../../api/dental';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { Alert, Button, Modal, Select, Textarea } from '../ui';

export interface ChartSettingsDialogProps {
  open: boolean;
  chart: dentalApi.DentalChart;
  onClose: () => void;
  onSaved: (chart: dentalApi.DentalChart) => void;
}

const CHART_TYPES: dentalApi.DentalChartType[] = ['adult', 'child'];

export function ChartSettingsDialog({ open, chart, onClose, onSaved }: ChartSettingsDialogProps) {
  const { t } = useTranslation();
  const form = useFieldErrors();
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState({ chart_type: chart.chart_type, notes: chart.notes ?? '' });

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

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('dental.settings_dialog.title')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" form="chart-settings-form" isLoading={saving}>{t('dental.settings_dialog.submit')}</Button>
        </>
      }
    >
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
    </Modal>
  );
}

export default ChartSettingsDialog;
