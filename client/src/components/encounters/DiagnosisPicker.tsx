import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ClipboardCheck } from 'lucide-react';
import * as encountersApi from '../../api/encounters';
import * as catalogApi from '../../api/clinical-catalog';
import { isApiError } from '../../api/client';
import { useToothLabelMode } from '../../hooks/useToothLabelMode';
import { dateLocale } from '../../utils/date';
import { toothLabelOf } from '../dental/teeth';
import { Alert, Badge, Button, Combobox, Select } from '../ui';
import { namesOf } from './findings/FindingRow';

/** A diagnosis a service may name: one of this visit's, or (051) one of the patient's other visits. */
type Linkable = Pick<encountersApi.Diagnosis, 'id' | 'code' | 'name' | 'name_ar' | 'tooth_numbers'>;

/**
 * 051 (MVP v1.49 §9 rule 26; spec FR-015): the diagnosis a new service is pre-linked to — the one whose teeth include the
 * service's (first) tooth, this visit's before the earlier ones; else this visit's only diagnosis; else the only one offered;
 * else none (the user picks).
 */
export const autoPickDiagnosis = (visit: readonly Linkable[], earlier: readonly Linkable[], tooth: number | null): string => {
  if (tooth != null) {
    const byTooth = [...visit, ...earlier].find((d) => d.tooth_numbers.includes(tooth));
    if (byTooth) return byTooth.id;
  }
  if (visit.length === 1) return visit[0].id;
  if (visit.length + earlier.length === 1) return (visit[0] ?? earlier[0]).id;
  return '';
};

export interface DiagnosisPickerProps {
  encounterId: string;
  /** This visit's findings of kind diagnosis (a chronic condition is history, not a service's reason). */
  visitDiagnoses: encountersApi.Diagnosis[];
  /** The patient's diagnoses of their other visits, within the reader's scope (newest first). */
  earlierDiagnoses: encountersApi.EarlierDiagnosis[];
  /** The link an edited service already has, when it is no longer offered (its visit cancelled, another doctor's). */
  current?: encountersApi.LinkedDiagnosis | null;
  value: string;
  onChange: (id: string) => void;
  /** The clinic's *Services need a diagnosis* (§5): a link is required. */
  required: boolean;
  error?: string;
  /** Diagnoses may be recorded here (Encounters Update on an open visit). */
  canAdd: boolean;
  /** A diagnosis recorded in place — the page adds it to the visit's findings. */
  onAdded: (diagnosis: encountersApi.Diagnosis) => void;
  /** *Open Diagnosis*: the page leaves the dialog for the visit's *Diagnosis* section. */
  onOpenDiagnosis?: () => void;
}

/**
 * 051 (MVP v1.49 §9 rule 26): *For diagnosis* on the service form — this visit's diagnoses, then the earlier visits'; with none
 * on this visit a reminder (a warning when the clinic requires the link), *Open Diagnosis* and an inline *Add diagnosis*
 * (catalogue search or free text, recorded first, then picked — no section switch, `docs/rules.md` §6a).
 */
export function DiagnosisPicker({
  encounterId, visitDiagnoses, earlierDiagnoses, current = null, value, onChange, required, error, canAdd, onAdded, onOpenDiagnosis,
}: DiagnosisPickerProps) {
  const { t, i18n } = useTranslation();
  const [labelMode] = useToothLabelMode();
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  const teethOf = (d: Linkable) => (d.tooth_numbers.length > 0 ? ` · ${d.tooth_numbers.map((n) => toothLabelOf(n, labelMode)).join(', ')}` : '');
  const labelOf = (d: Linkable) => `${d.code ? `${d.code} · ` : ''}${namesOf(d, i18n.language).main}${teethOf(d)}`;
  const dayOf = (iso: string) => new Date(iso).toLocaleDateString(dateLocale(i18n.language), { timeZone: 'UTC' });

  const offered = new Set([...visitDiagnoses, ...earlierDiagnoses].map((d) => d.id));
  const options = [
    { value: '', label: required ? t('encounter.procedure.choose_diagnosis') : t('encounter.procedure.no_diagnosis') },
    ...visitDiagnoses.map((d) => ({ value: d.id, label: labelOf(d), group: t('encounter.procedure.diagnosis_this_visit') })),
    ...earlierDiagnoses.map((d) => ({
      value: d.id,
      label: `${labelOf(d)} — ${d.encounter_number} · ${dayOf(d.encounter_date)}`,
      group: t('encounter.procedure.diagnosis_earlier_visits'),
    })),
    ...(current && !offered.has(current.id)
      ? [{ value: current.id, label: `${current.code ? `${current.code} · ` : ''}${namesOf(current, i18n.language).main}` }]
      : []),
  ];

  const record = async (input: encountersApi.DiagnosisInput) => {
    setAdding(true);
    setAddError(null);
    try {
      // The first diagnosis of a visit starts as Primary (014 S009-3), as in the *Diagnosis* section.
      const hasPrimary = visitDiagnoses.some((d) => d.type === 'primary');
      const saved = await encountersApi.addDiagnosis(encounterId, { ...input, kind: 'diagnosis', ...(hasPrimary ? {} : { type: 'primary' as const }) });
      onAdded(saved);
      onChange(saved.id);
    } catch (err) {
      setAddError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setAdding(false);
    }
  };

  const none = visitDiagnoses.length === 0;

  return (
    <div className="space-y-ds-2" data-testid="diagnosis-picker">
      {options.length > 1 && (
        <Select
          name="diagnosis_id"
          label={t('encounter.procedure.for_diagnosis')}
          required={required}
          value={value}
          error={error}
          onChange={(e) => onChange(e.target.value)}
          options={options}
        />
      )}
      {none && (
        <div className="space-y-ds-2" data-testid="diagnosis-reminder">
          <Alert variant={required ? 'warning' : 'info'}>
            <span className="flex flex-wrap items-center gap-ds-2">
              <span>{t(required ? 'encounter.services.diagnosis_reminder_required' : 'encounter.services.diagnosis_reminder')}</span>
              {onOpenDiagnosis && (
                <Button size="sm" variant="secondary" onClick={onOpenDiagnosis}>
                  <ClipboardCheck className="h-4 w-4" aria-hidden="true" />
                  {t('encounter.services.open_diagnosis')}
                </Button>
              )}
            </span>
          </Alert>
          {options.length <= 1 && error && <p className="text-sm text-danger">{error}</p>}
          {canAdd && (
            <Combobox<catalogApi.CatalogItem>
              name="add_diagnosis"
              label={t('encounter.procedure.add_diagnosis')}
              placeholder={t('encounter.findings.search_placeholder')}
              minChars={0}
              disabled={adding}
              loadOptions={(query) => (query ? catalogApi.search(query, 'diagnosis') : catalogApi.mostUsed('diagnosis'))}
              getKey={(item) => item.id}
              onSelect={(item) => void record({ catalog_item_id: item.id })}
              footer={(query) => (query.trim() ? { label: t('encounter.findings.add_free_text', { text: query.trim() }), onSelect: () => void record({ name: query.trim() }) } : null)}
              renderOption={(item) => {
                const { main, other } = namesOf(item, i18n.language);
                return (
                  <span className="flex flex-wrap items-center gap-ds-2">
                    {item.code && <Badge variant="secondary"><span dir="ltr">{item.code}</span></Badge>}
                    <span className="font-medium">{main}</span>
                    {other && <span className="text-sm text-text-secondary">{other}</span>}
                  </span>
                );
              }}
            />
          )}
          {addError && <Alert variant="error">{addError}</Alert>}
        </div>
      )}
    </div>
  );
}

export default DiagnosisPicker;
