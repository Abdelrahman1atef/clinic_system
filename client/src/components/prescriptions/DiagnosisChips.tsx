import { useTranslation } from 'react-i18next';
import { Chip } from '../ui';

export interface VisitDiagnosis {
  id: string;
  code: string | null;
  name: string;
  name_ar: string | null;
}

export interface DiagnosisChipsProps {
  /** The visit's diagnosis-kind findings (RX5: only these can be linked). */
  diagnoses: readonly VisitDiagnosis[];
  selected: readonly string[];
  disabled?: boolean;
  onToggle: (diagnosisId: string) => void;
}

/**
 * 053 (MVP v1.51 §28 RX5): the visit's diagnoses as toggle chips — a pressed chip is linked to the prescription (its ICD-10 code
 * prints; insurers' pharmacy claims ask for one). The confirmed primary ones come pre-selected from the server.
 */
export function DiagnosisChips({ diagnoses, selected, disabled, onToggle }: DiagnosisChipsProps) {
  const { t, i18n } = useTranslation();
  const arabic = i18n.language.startsWith('ar');
  return (
    <fieldset className="space-y-ds-2">
      <legend className="text-sm font-semibold text-text">{t('prescriptions.panel.diagnoses')}</legend>
      {diagnoses.length === 0 ? (
        <p className="text-sm text-text-secondary">{t('prescriptions.panel.no_diagnoses')}</p>
      ) : (
        <div className="flex flex-wrap gap-ds-2">
          {diagnoses.map((d) => (
            <Chip key={d.id} pressed={selected.includes(d.id)} disabled={disabled} data-testid="rx-diagnosis-chip" onClick={() => onToggle(d.id)}>
              {d.code && <span dir="ltr">{d.code}</span>} {arabic ? d.name_ar || d.name : d.name}
            </Chip>
          ))}
        </div>
      )}
    </fieldset>
  );
}

export default DiagnosisChips;
