import { useTranslation } from 'react-i18next';
import { personNames } from '../../../utils/names';
import { Pencil, Pill, Trash2 } from 'lucide-react';
import * as encountersApi from '../../../api/encounters';
import { useToothLabelMode } from '../../../hooks/useToothLabelMode';
import { PickOnChartButton } from '../../dental/picker/PickOnChartButton';
import { TEETH, toothLabel } from '../../dental/teeth';
import { RecordListItem, Badge, Button, Chip, SegmentedControl, type BadgeVariant } from '../../ui';
import { chartActionOf } from './addToChart';

export const KIND_VARIANT: Record<encountersApi.FindingKind, BadgeVariant> = {
  diagnosis: 'primary', symptom: 'info', sign: 'warning', chronic_condition: 'secondary',
};

/** The finding's name in the UI language, the other language muted after it (spec §9 v1.10: names are bilingual). */
export const namesOf = (f: { name: string; name_ar: string | null }, language: string) => {
  const arabic = language.startsWith('ar');
  const main = arabic ? f.name_ar || f.name : f.name;
  const alternate = arabic ? f.name : f.name_ar;
  return { main, other: alternate && alternate !== main ? alternate : null };
};

export interface FindingRowProps {
  finding: encountersApi.Diagnosis;
  number?: number;
  /** The user may change this finding (open visit and permitted for its kind). */
  editable: boolean;
  /** A one-click change is being saved. */
  saving: boolean;
  /** *Add to chart* is offered (open visit, `dental_chart:write`). */
  canAddToChart: boolean;
  addingToChart: boolean;
  addedToChart: boolean;
  onRole: (type: encountersApi.DiagnosisType) => void;
  onCertainty: (certainty: encountersApi.DiagnosisCertainty) => void;
  onPickTeeth: () => void;
  onAddToChart: () => void;
  onEdit: () => void;
  onRemove: () => void;
  /** 053 (MVP v1.51 §9 rule 16): *Prescribe* — given on a diagnosis row while the visit takes prescriptions. */
  onPrescribe?: () => void;
}

/** One finding of the visit (contracts/ui.md §2). Role and certainty save on a click; teeth show in the user's notation. */
export function FindingRow({
  finding, number, editable, saving, canAddToChart, addingToChart, addedToChart, onRole, onCertainty, onPickTeeth, onAddToChart, onEdit, onRemove, onPrescribe,
}: FindingRowProps) {
  const { t, i18n } = useTranslation();
  const recorder = finding.recorder ? personNames(finding.recorder, i18n.language).primary : '';
  const [labelMode] = useToothLabelMode();
  const { main, other } = namesOf(finding, i18n.language);
  const isDiagnosis = finding.kind === 'diagnosis';
  const showAddToChart = canAddToChart && finding.tooth_numbers.length > 0 && chartActionOf(finding) !== null;

  return (
    <RecordListItem data-finding-id={finding.id} data-kind={finding.kind} className="flex flex-col gap-ds-1 border-b border-border py-ds-2 last:border-b-0">
      <div className="flex flex-wrap items-center justify-between gap-ds-1">
        <div className="flex min-w-0 flex-nowrap items-baseline gap-ds-1" dir={i18n.dir(i18n.language)}>
              {number !== undefined && <span className="shrink-0 text-xs text-text-secondary">{number}.</span>}
              <span className="min-w-0 break-words text-base font-semibold text-text" dir="auto">{main}</span>
            {finding.code && <Badge variant="secondary"><span dir="ltr">{finding.code}</span></Badge>}
            {finding.severity && <Badge variant="neutral">{t(`encounter.diagnosis.severity_${finding.severity}`)}</Badge>}
            {/* 021 US7 (FR-048): the side of a finding without teeth. */}
            {finding.laterality && (
              <Badge variant="info" data-testid="finding-side">{t(`encounter.findings.side_named.${finding.laterality}`)}</Badge>
            )}
        </div>
        {(editable || onPrescribe) && (
          <span className="flex flex-wrap items-center gap-ds-1">
            {editable && <PickOnChartButton onClick={onPickTeeth} disabled={saving} />}
            {onPrescribe && (
              <Button variant="secondary" size="sm" onClick={onPrescribe} data-testid="prescribe-diagnosis" aria-label={t('prescriptions.prescribe')} title={t('prescriptions.prescribe')}>
                <Pill className="h-4 w-4" aria-hidden="true" />
              </Button>
            )}
            {editable && (
              <>
                <Button data-row-details variant="secondary" size="sm" className="text-primary" aria-label={t('common.edit')} title={t('common.edit')} onClick={onEdit}><Pencil className="h-4 w-4" aria-hidden="true" /></Button>
                <Button variant="danger" size="sm" aria-label={t('common.delete')} title={t('common.delete')} onClick={onRemove}>
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </Button>
              </>
            )}
          </span>
        )}
      </div>

      {(other || recorder) && (
        <div className="flex flex-wrap items-baseline gap-x-ds-3 gap-y-ds-1">
          {other && <span className="break-words text-sm text-text-secondary" dir="auto">{other}</span>}
          {recorder && (
            <span className="break-words text-xs text-text-secondary" data-testid="finding-recorder">
              {t('encounter.findings.recorded_by', { name: recorder })}
            </span>
          )}
        </div>
      )}

      {isDiagnosis && (
        <div className="flex flex-wrap items-center gap-ds-2">
          {editable ? (
            <>
              <SegmentedControl
                name={`role-${finding.id}`}
                className="max-w-max"
                size="sm"
                aria-label={t('encounter.findings.role_label')}
                disabled={saving}
                value={finding.type}
                onChange={(value) => value && onRole(value as encountersApi.DiagnosisType)}
                options={encountersApi.DIAGNOSIS_TYPES.map((v) => ({ value: v, label: t(`encounter.findings.role.${v}`) }))}
              />
              <SegmentedControl
                name={`certainty-${finding.id}`}
                className="max-w-max"
                size="sm"
                aria-label={t('encounter.findings.certainty_label')}
                disabled={saving}
                value={finding.certainty}
                onChange={(value) => value && onCertainty(value as encountersApi.DiagnosisCertainty)}
                options={encountersApi.DIAGNOSIS_CERTAINTIES.map((v) => ({ value: v, label: t(`encounter.findings.certainty.${v}`) }))}
              />
            </>
          ) : (
            <>
              {finding.type && <Badge variant={finding.type === 'primary' ? 'primary' : 'neutral'}>{t(`encounter.findings.role.${finding.type}`)}</Badge>}
              <Badge variant="info">{finding.certainty ? t(`encounter.findings.certainty.${finding.certainty}`) : '—'}</Badge>
            </>
          )}
        </div>
      )}

      {(finding.tooth_numbers.length > 0 || editable) && (
        <div className="flex flex-wrap items-center gap-ds-2">
          {finding.tooth_numbers.map((n) => {
            const tooth = TEETH.get(n);
            return (
              <Chip key={n} size="sm" disabled data-testid="finding-tooth">
                {tooth ? toothLabel(tooth, labelMode) : n}
              </Chip>
            );
          })}
          {showAddToChart && !addedToChart && (
            <Button size="sm" variant="secondary" isLoading={addingToChart} onClick={onAddToChart}>{t('encounter.findings.add_to_chart')}</Button>
          )}
          {addedToChart && <Badge variant="success">{t('encounter.findings.added_to_chart')}</Badge>}
        </div>
      )}
    </RecordListItem>
  );
}

export default FindingRow;
